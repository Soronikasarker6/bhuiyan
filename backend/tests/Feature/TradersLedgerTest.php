<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\AuditLog;
use App\Models\Category;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\Transaction;
use App\Models\User;
use App\Services\BackupService;
use App\Services\LedgerService;
use App\Support\Company;
use App\Support\CompanyContext;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\ActsInEachBusiness;
use Tests\TestCase;

/**
 * Bhuiyan Traders' Cash & Bank Ledger runs through the same controllers and
 * service as Bhuiyan Industry's, separated by a company column and a global
 * scope. These tests are the separation: nothing written on one side may be
 * visible, editable, deletable or countable from the other, through any route.
 */
class TradersLedgerTest extends TestCase
{
    use RefreshDatabase, ActsInEachBusiness;

    private Account $industryCash;

    private Account $industryBank;

    private Account $tradersCash;

    private Account $tradersBank;

    private Category $salesIn;

    private Category $rentOut;

    /** Categories are per company — Traders uses its own. */
    private Category $tradersSalesIn;

    private Category $tradersRentOut;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);

        $this->industryCash = Account::create(['name' => 'Cash', 'kind' => 'cash', 'system' => true]);
        $this->industryBank = Account::create(['name' => 'UCB', 'kind' => 'bank', 'system' => false]);
        // The migration seeds Traders' protected Cash account.
        $this->tradersCash = Account::ofCompany(Company::TRADERS)->where('system', true)->firstOrFail();
        $this->tradersBank = app(CompanyContext::class)->run(Company::TRADERS, fn () => Account::create(['name' => 'Traders Bank', 'kind' => 'bank']));

        $this->salesIn = Category::create(['name' => 'Sales receipt', 'direction' => 'in']);
        $this->rentOut = Category::create(['name' => 'Rent', 'direction' => 'out']);
        [$this->tradersSalesIn, $this->tradersRentOut] = app(CompanyContext::class)->run(Company::TRADERS, fn () => [
            Category::create(['name' => 'Sales receipt', 'direction' => 'in']),
            Category::create(['name' => 'Rent', 'direction' => 'out']),
        ]);

        Sanctum::actingAs($this->admin(), [], 'sanctum');
    }

    private function admin(): User
    {
        $user = User::factory()->create();
        $user->assignRole('Admin');

        return $user;
    }

    private function entry(string $prefix, Account $account, string $direction, float $amount, string $date = '2026-11-10')
    {
        return $this->postJson("/api{$prefix}/transactions", [
            'date' => $date,
            'details' => "{$prefix} entry",
            'account_id' => $account->id,
            'direction' => $direction,
            'category_id' => $prefix === '/traders'
                ? ($direction === 'in' ? $this->tradersSalesIn->id : $this->tradersRentOut->id)
                : ($direction === 'in' ? $this->salesIn->id : $this->rentOut->id),
            'amount' => $amount,
        ]);
    }

    // ------------------------------------------------------------ the split

    public function test_migration_gives_traders_its_own_protected_cash_account_and_leaves_industry_rows_industry(): void
    {
        $this->assertSame(Company::TRADERS, $this->tradersCash->company);
        $this->assertTrue($this->tradersCash->system);
        $this->assertSame(Company::INDUSTRY, $this->industryCash->fresh()->company);
        // Industry's account list does not include Traders' accounts.
        $this->assertEqualsCanonicalizing(['Cash', 'UCB'], Account::pluck('name')->all());
    }

    public function test_a_traders_entry_is_saved_under_traders_only(): void
    {
        $res = $this->entry('/traders', $this->tradersCash, 'in', 5000)->assertCreated();

        $tx = Transaction::ofCompany(Company::TRADERS)->findOrFail($res->json('id'));
        $this->assertSame(Company::TRADERS, $tx->company);

        // Invisible to every Industry read path.
        $this->assertNull(Transaction::find($tx->id));
        $this->assertSame([], collect($this->getJson('/api/app-data')->json('transactions'))->pluck('id')->all());
        $this->assertSame([], collect($this->getJson('/api/transactions')->json())->all());
    }

    public function test_traders_data_endpoint_contains_only_traders_records(): void
    {
        $this->entry('', $this->industryCash, 'in', 1000)->assertCreated();
        $this->entry('/traders', $this->tradersBank, 'in', 2000)->assertCreated();

        $data = $this->getJson('/api/traders/ledger-data')->assertOk();

        $this->assertEqualsCanonicalizing([$this->tradersCash->id, $this->tradersBank->id], collect($data->json('accounts'))->pluck('id')->all());
        $this->assertSame([2000.0], collect($data->json('transactions'))->pluck('amount')->map(fn ($a) => (float) $a)->all());
        // Categories are shared labels.
        $this->assertCount(2, $data->json('categories'));

        $industry = $this->getJson('/api/app-data')->json();
        $this->assertSame([1000.0], collect($industry['transactions'])->pluck('amount')->map(fn ($a) => (float) $a)->all());
        $this->assertNotContains($this->tradersCash->id, collect($industry['accounts'])->pluck('id')->all());
    }

    public function test_balances_and_running_balances_are_independent(): void
    {
        $this->entry('', $this->industryCash, 'in', 10000)->assertCreated();
        $this->entry('', $this->industryCash, 'out', 3000)->assertCreated();
        $this->entry('/traders', $this->tradersCash, 'in', 700)->assertCreated();
        $this->entry('/traders', $this->tradersCash, 'out', 200)->assertCreated();

        $industryRows = collect($this->getJson('/api/transactions')->json());
        $tradersRows = collect($this->getJson('/api/traders/transactions')->json());

        $this->assertCount(2, $industryRows);
        $this->assertCount(2, $tradersRows);
        // Running balance after each side's own Cash Out: 10,000 − 3,000 and 700 − 200.
        $this->assertEqualsWithDelta(7000, $industryRows->firstWhere('direction', 'out')['balance'], 0.01);
        $this->assertEqualsWithDelta(500, $tradersRows->firstWhere('direction', 'out')['balance'], 0.01);
        $this->assertEqualsWithDelta(10000, $industryRows->firstWhere('direction', 'in')['balance'], 0.01);
        $this->assertEqualsWithDelta(700, $tradersRows->firstWhere('direction', 'in')['balance'], 0.01);

        $ledger = app(LedgerService::class);
        $this->assertEqualsWithDelta(7000, $ledger->accountBalances()->sum('balance'), 0.01);
        $tradersTotal = app(CompanyContext::class)->run(Company::TRADERS, fn () => $ledger->accountBalances()->sum('balance'));
        $this->assertEqualsWithDelta(500, $tradersTotal, 0.01);
    }

    // -------------------------------------------- no crossing between books

    public function test_neither_side_can_post_against_the_other_sides_account(): void
    {
        $this->entry('', $this->tradersCash, 'in', 100)->assertStatus(422)->assertJsonValidationErrors('account_id');
        $this->entry('/traders', $this->industryCash, 'in', 100)->assertStatus(422)->assertJsonValidationErrors('account_id');

        $this->postJson('/api/traders/transactions/transfer', [
            'date' => '2026-11-10', 'from_account_id' => $this->tradersCash->id, 'to_account_id' => $this->industryBank->id, 'amount' => 50,
        ])->assertStatus(422)->assertJsonValidationErrors('to_account_id');

        $this->assertSame(0, Transaction::ofCompany(Company::TRADERS)->count());
        $this->assertSame(0, Transaction::count());
    }

    public function test_editing_or_deleting_across_books_is_not_found_and_changes_nothing(): void
    {
        $industryId = $this->entry('', $this->industryCash, 'in', 1000)->json('id');
        $tradersId = $this->entry('/traders', $this->tradersCash, 'in', 2000)->json('id');

        $edit = fn (Account $a, Category $c) => ['date' => '2026-11-11', 'account_id' => $a->id, 'direction' => 'in', 'category_id' => $c->id, 'amount' => 1];

        $this->putJson("/api/traders/transactions/{$industryId}", $edit($this->tradersCash, $this->tradersSalesIn))->assertNotFound();
        $this->deleteJson("/api/traders/transactions/{$industryId}")->assertNotFound();
        $this->putJson("/api/transactions/{$tradersId}", $edit($this->industryCash, $this->salesIn))->assertNotFound();
        $this->deleteJson("/api/transactions/{$tradersId}")->assertNotFound();
        $this->putJson("/api/traders/accounts/{$this->industryBank->id}", ['name' => 'Hijacked', 'kind' => 'bank'])->assertNotFound();
        $this->deleteJson("/api/accounts/{$this->tradersBank->id}")->assertNotFound();

        $this->assertEqualsWithDelta(1000, Transaction::findOrFail($industryId)->amount, 0.01);
        $this->assertEqualsWithDelta(2000, Transaction::ofCompany(Company::TRADERS)->findOrFail($tradersId)->amount, 0.01);
        $this->assertSame('UCB', $this->industryBank->fresh()->name);
    }

    public function test_editing_and_voiding_a_traders_entry_leaves_industry_untouched(): void
    {
        $industryId = $this->entry('', $this->industryCash, 'in', 1000)->json('id');
        $industryBefore = Transaction::findOrFail($industryId)->toArray();
        $tradersId = $this->entry('/traders', $this->tradersCash, 'in', 2000)->json('id');

        $this->putJson("/api/traders/transactions/{$tradersId}", [
            'date' => '2026-11-12', 'account_id' => $this->tradersBank->id, 'direction' => 'in',
            'category_id' => $this->tradersSalesIn->id, 'amount' => 2500, 'details' => 'corrected',
        ])->assertOk();
        $edited = Transaction::ofCompany(Company::TRADERS)->findOrFail($tradersId);
        $this->assertEqualsWithDelta(2500, $edited->amount, 0.01);
        $this->assertSame($this->tradersBank->id, $edited->account_id);

        $this->deleteJson("/api/traders/transactions/{$tradersId}", ['reason' => 'test'])->assertNoContent();
        $this->assertSoftDeleted('transactions', ['id' => $tradersId]);
        $this->postJson("/api/traders/transactions/{$tradersId}/restore")->assertOk();
        $this->assertNotSoftDeleted('transactions', ['id' => $tradersId]);

        $this->assertSame($industryBefore, Transaction::findOrFail($industryId)->toArray());
    }

    public function test_transfers_stay_inside_traders(): void
    {
        $this->entry('/traders', $this->tradersCash, 'in', 1000)->assertCreated();
        $this->postJson('/api/traders/transactions/transfer', [
            'date' => '2026-11-10', 'from_account_id' => $this->tradersCash->id, 'to_account_id' => $this->tradersBank->id, 'amount' => 400,
        ])->assertCreated();

        $legs = Transaction::ofCompany(Company::TRADERS)->whereNotNull('transfer_id')->get();
        $this->assertCount(2, $legs);
        $this->assertTrue($legs->every(fn ($t) => $t->company === Company::TRADERS));
        $this->assertSame(0, Transaction::count(), 'nothing landed in Industry');
    }

    public function test_customer_payments_cannot_be_recorded_in_the_traders_ledger(): void
    {
        $customer = Customer::create(['name' => 'Dhaka Ceramics', 'opening_balance' => 0]);

        $this->postJson('/api/traders/transactions', [
            'date' => '2026-11-10', 'account_id' => $this->tradersCash->id, 'direction' => 'in',
            'category_id' => $this->tradersSalesIn->id, 'amount' => 500, 'customer_id' => $customer->id,
        ])->assertStatus(422);

        $this->assertSame(0, Transaction::ofCompany(Company::TRADERS)->count());
        $this->assertSame(0, CustomerTransaction::count());
    }

    // --------------------------------------------- Industry views stay clean

    public function test_industry_reports_and_dashboard_never_include_traders(): void
    {
        $this->entry('', $this->industryCash, 'in', 1000)->assertCreated();
        $this->entry('/traders', $this->tradersCash, 'in', 999_999)->assertCreated();

        $cashLedger = $this->getJson('/api/reports/cash-ledger')->assertOk()->json();
        $this->assertStringNotContainsString('999999', json_encode($cashLedger));
        $this->assertStringNotContainsString('999999', json_encode($this->getJson('/api/dashboard/summary')->assertOk()->json()));
        $this->assertEqualsWithDelta(1000, app(LedgerService::class)->accountBalances()->sum('balance'), 0.01);
    }

    // ----------------------------------------------------- accounts & rules

    public function test_traders_accounts_are_managed_separately(): void
    {
        $id = $this->postJson('/api/traders/accounts', ['name' => 'Traders DBBL', 'kind' => 'bank'])->assertCreated()->json('id');

        $this->assertSame(Company::TRADERS, Account::ofCompany(Company::TRADERS)->findOrFail($id)->company);
        $this->assertNotContains('Traders DBBL', collect($this->getJson('/api/accounts')->json())->pluck('name')->all());
        $this->assertContains('Traders DBBL', collect($this->getJson('/api/traders/accounts')->json())->pluck('name')->all());

        $this->deleteJson("/api/traders/accounts/{$this->tradersCash->id}")->assertStatus(422); // protected Cash
        $this->deleteJson("/api/traders/accounts/{$id}")->assertNoContent();
    }

    public function test_traders_actions_are_labelled_as_traders_in_the_audit_trail(): void
    {
        $this->entry('/traders', $this->tradersCash, 'in', 300)->assertCreated();
        $this->entry('', $this->industryCash, 'in', 100)->assertCreated();

        $modules = AuditLog::pluck('module')->all();
        $this->assertContains('Bhuiyan Traders — Cash & Bank Ledger', $modules);
        $this->assertContains('Cash & Bank Ledger', $modules);
    }

    public function test_permissions_match_the_industry_ledger(): void
    {
        $staff = User::factory()->create();
        $staff->assignRole('Staff'); // view + create, no edit/delete
        Sanctum::actingAs($staff, [], 'sanctum');

        $this->getJson('/api/traders/ledger-data')->assertOk();
        $id = $this->entry('/traders', $this->tradersCash, 'in', 50)->assertCreated()->json('id');
        $this->deleteJson("/api/traders/transactions/{$id}")->assertForbidden();
        $this->postJson('/api/traders/accounts', ['name' => 'X', 'kind' => 'bank'])->assertForbidden();

        $nobody = User::factory()->create();
        Sanctum::actingAs($nobody, [], 'sanctum');
        $this->getJson('/api/traders/ledger-data')->assertForbidden();
    }

    public function test_the_context_does_not_leak_into_the_next_request(): void
    {
        $this->getJson('/api/traders/ledger-data')->assertOk();
        // A fresh request after a Traders one sees Industry again.
        $this->assertSame(Company::INDUSTRY, app(CompanyContext::class)->current());
        $this->assertEqualsCanonicalizing(['Cash', 'UCB'], collect($this->getJson('/api/accounts')->json())->pluck('name')->all());
    }

    public function test_bulk_deletes_never_reach_the_other_companys_rows(): void
    {
        $this->entry('', $this->industryCash, 'in', 100)->assertCreated();
        $this->entry('/traders', $this->tradersCash, 'in', 200)->assertCreated();

        // Laravel's bulk forceDelete normally skips global scopes; ours must not.
        Transaction::withTrashed()->where('amount', '>', 0)->forceDelete();
        $this->assertSame(0, Transaction::count());
        $this->assertSame(1, Transaction::ofCompany(Company::TRADERS)->count(), 'Traders row survived an Industry bulk delete');

        app(CompanyContext::class)->run(Company::TRADERS, fn () => Transaction::query()->delete()); // soft delete
        $this->assertSame(0, Transaction::ofCompany(Company::TRADERS)->count());
        $this->assertSame(1, Transaction::ofCompany(Company::TRADERS)->withTrashed()->count());

        Account::where('kind', 'bank')->delete();
        $this->assertNotNull($this->tradersBank->fresh(), 'Traders bank survived an Industry bulk account delete');
        $this->assertNull(Account::find($this->industryBank->id));
    }

    public function test_the_json_backup_export_includes_both_books(): void
    {
        $this->entry('', $this->industryCash, 'in', 100)->assertCreated();
        $this->entry('/traders', $this->tradersCash, 'in', 200)->assertCreated();

        $export = app(BackupService::class)->exportAll()['data'];
        $this->assertCount(1, $export['transactions']);
        $this->assertCount(1, $export['traders_transactions']);
        $this->assertCount(2, $export['traders_accounts']);
    }
}
