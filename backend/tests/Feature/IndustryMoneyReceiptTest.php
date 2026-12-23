<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\TraderMoneyReceipt;
use App\Models\Transaction;
use App\Models\User;
use App\Services\CustomerLedgerService;
use App\Support\Company;
use App\Support\CompanyContext;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Money Receipts on Bhuiyan Industry's books — same rules as Traders, kept apart from them. */
class IndustryMoneyReceiptTest extends TestCase
{
    use RefreshDatabase;

    private Account $bank;

    private Customer $customer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);
        [$this->bank, $this->customer] = $this->industry(fn () => [
            Account::create(['name' => 'Industry Bank', 'kind' => 'bank']),
            Customer::create(['name' => 'Rahim Cement']),
        ]);
        $admin = User::factory()->create();
        $admin->assignRole('Admin');
        Sanctum::actingAs($admin, [], 'sanctum');
    }

    private function industry(callable $fn): mixed
    {
        return app(CompanyContext::class)->run(Company::INDUSTRY, $fn);
    }

    private function balance(): float
    {
        return $this->industry(fn () => (float) CustomerTransaction::where('customer_id', $this->customer->id)->sum('debit')
            - (float) CustomerTransaction::where('customer_id', $this->customer->id)->sum('credit'));
    }

    public function test_cheque_details_are_optional_for_industry_too(): void
    {
        $this->postJson('/api/money-receipts', [
            'date' => '2026-12-10', 'customer_id' => $this->customer->id, 'amount' => 3000, 'method' => 'cheque',
        ])->assertCreated()->assertJson(['method' => 'cheque', 'bank_name' => null, 'cheque_no' => null, 'cheque_date' => null]);
        $this->assertSame(-3000.0, $this->balance());
    }

    public function test_receipt_credits_customer_then_posts_once_then_cancel_reverses(): void
    {
        $id = $this->postJson('/api/money-receipts', [
            'date' => '2026-12-10', 'customer_id' => $this->customer->id, 'amount' => 3000, 'method' => 'cheque',
            'bank_name' => 'Eastern Bank', 'cheque_no' => '777', 'cheque_date' => '2026-12-10',
        ])->assertCreated()->assertJsonPath('receipt_no', 'MR-2026-001')->json('id');

        $this->assertSame(-3000.0, $this->balance());
        $this->assertSame(0, $this->industry(fn () => Transaction::count()));
        $this->assertSame('industry', TraderMoneyReceipt::ofCompany('industry')->findOrFail($id)->company);
        $this->assertSame(0, TraderMoneyReceipt::ofCompany('traders')->count());
        $this->getJson('/api/money-receipts')->assertOk()->assertJsonCount(1);

        $this->postJson("/api/money-receipts/{$id}/post", ['account_id' => $this->bank->id, 'date' => '2026-12-10'])->assertOk()->assertJsonPath('status', 'posted');
        $this->postJson("/api/money-receipts/{$id}/post", ['account_id' => $this->bank->id, 'date' => '2026-12-10'])->assertStatus(422);
        $this->assertSame(1, $this->industry(fn () => Transaction::count()));
        $this->assertSame(-3000.0, $this->balance());
        // The register lists the posted Cash In with its TX reference (computed from the id, not a column).
        $txId = $this->industry(fn () => Transaction::sole()->id);
        $this->getJson('/api/money-receipts')->assertOk()
            ->assertJsonPath('0.cash_transaction.id', $txId)
            ->assertJsonPath('0.cash_transaction.reference', Transaction::referenceFor($txId));

        $this->postJson("/api/money-receipts/{$id}/bounce", ['reason' => 'Insufficient funds'])->assertOk()->assertJsonPath('status', 'bounced');
        $this->assertSame(0.0, $this->balance());
        $this->assertSame(0, $this->industry(fn () => Transaction::count()));
    }

    // ------------------------------------------------------------ transport cost (same rules as Traders)

    /** Live (not voided) ledger rows of the test customer, by type. */
    private function rows(string $type): \Illuminate\Support\Collection
    {
        return $this->industry(fn () => CustomerTransaction::where('customer_id', $this->customer->id)->where('type', $type)->get());
    }

    public function test_industry_receipt_charges_transport_and_posts_the_grand_total_once(): void
    {
        $this->industry(fn () => CustomerTransaction::create([
            'customer_id' => $this->customer->id, 'date' => '2026-12-01', 'type' => 'opening_balance',
            'reference' => 'OPN-001', 'debit' => 80000, 'credit' => 0,
        ]));
        $r = $this->postJson('/api/money-receipts', [
            'date' => '2026-12-10', 'customer_id' => $this->customer->id, 'amount' => 50000, 'transport_cost' => 2000, 'method' => 'cash',
        ])->assertCreated()->assertJsonPath('transport_cost', 2000)->json();

        // Transport debit 2,000 + payment credit 52,000, both linked; due drops by 50,000 only.
        $this->assertSame(2000.0, $this->rows('other')->sole()->debit);
        $this->assertSame(52000.0, $this->rows('payment')->sole()->credit);
        $this->assertSame($this->rows('other')->sole()->id, $r['transport_charge_transaction_id']);
        $this->assertSame(30000.0, $this->balance());
        $this->assertSame(0, $this->industry(fn () => Transaction::count()));
        // Kept in Industry's books only.
        $this->assertSame(0, CustomerTransaction::ofCompany('traders')->count());

        $this->postJson("/api/money-receipts/{$r['id']}/post", ['account_id' => $this->bank->id, 'date' => '2026-12-10'])->assertOk();
        $this->postJson("/api/money-receipts/{$r['id']}/post", ['account_id' => $this->bank->id, 'date' => '2026-12-10'])->assertStatus(422);
        $cash = $this->industry(fn () => Transaction::sole());
        $this->assertSame(52000.0, (float) $cash->amount);
        $this->assertSame($r['id'], $cash->trader_money_receipt_id);
        $this->assertSame(30000.0, $this->balance());

        // Cancelling reverses the payment, the charge and the Cash In.
        $this->postJson("/api/money-receipts/{$r['id']}/cancel", ['reason' => 'Entered twice'])->assertOk();
        $this->assertCount(0, $this->rows('payment'));
        $this->assertCount(0, $this->rows('other'));
        $this->assertSame(0, $this->industry(fn () => Transaction::count()));
        $this->assertSame(80000.0, $this->balance());
    }

    public function test_industry_transport_cost_is_optional_edited_in_place_and_cleared(): void
    {
        $base = ['date' => '2026-12-10', 'customer_id' => $this->customer->id, 'amount' => 3000, 'method' => 'cash'];

        // Left out or zero: exactly as before — no charge, credit = amount.
        $this->postJson('/api/money-receipts', $base + ['transport_cost' => 0])->assertCreated()->assertJsonPath('transport_cost', null);
        $id = $this->postJson('/api/money-receipts', $base)->assertCreated()->assertJsonPath('transport_cost', null)->json('id');
        $this->assertCount(0, $this->rows('other'));
        $this->assertSame(-6000.0, $this->balance());
        $this->postJson('/api/money-receipts', $base + ['transport_cost' => -1])->assertStatus(422)->assertJsonValidationErrors('transport_cost');

        $edit = ['date' => '2026-12-10', 'amount' => 3000, 'method' => 'cash'];
        $this->putJson("/api/money-receipts/{$id}", $edit + ['transport_cost' => 450.75])->assertOk()->assertJsonPath('transport_cost', 450.75);
        $this->putJson("/api/money-receipts/{$id}", $edit + ['transport_cost' => 500])->assertOk();
        $this->assertSame(500.0, $this->rows('other')->sole()->debit);
        $this->assertSame(-6000.0, $this->balance());

        $this->putJson("/api/money-receipts/{$id}", $edit + ['transport_cost' => null])->assertOk()->assertJsonPath('transport_cost', null);
        $this->assertCount(0, $this->rows('other'));
        $this->assertSame(-6000.0, $this->balance());
    }

    public function test_backup_includes_and_clearing_data_removes_industry_receipts(): void
    {
        $this->postJson('/api/money-receipts', [
            'date' => '2026-12-10', 'customer_id' => $this->customer->id, 'amount' => 1000, 'method' => 'cash',
        ])->assertCreated();

        $this->assertCount(1, $this->getJson('/api/backup/export')->assertOk()->json('data.money_receipts'));

        $this->postJson('/api/backup/clear-transactional')->assertSuccessful();
        $this->assertSame(0, TraderMoneyReceipt::ofCompany('industry')->count());
        $this->getJson('/api/money-receipts')->assertOk()->assertJsonCount(0);
    }

    public function test_clearing_industry_data_leaves_traders_books_untouched(): void
    {
        $ledger = app(CustomerLedgerService::class);
        $pay = fn (Customer $c, Account $a) => $ledger->recordPayment([
            'customer_id' => $c->id, 'date' => '2026-12-10', 'amount' => 700, 'method' => 'cash', 'account_id' => $a->id,
        ]);
        $this->industry(fn () => $pay($this->customer, $this->bank));
        app(CompanyContext::class)->run(Company::TRADERS, fn () => $pay(
            Customer::create(['name' => 'Traders Buyer']),
            Account::create(['name' => 'Traders Cash Box', 'kind' => 'cash']),
        ));

        $this->postJson('/api/backup/clear-transactional')->assertSuccessful();

        $this->assertSame(0, CustomerTransaction::ofCompany(Company::INDUSTRY)->withTrashed()->count());
        $this->assertSame(0, Transaction::ofCompany(Company::INDUSTRY)->withTrashed()->count());
        $this->assertSame(1, CustomerTransaction::ofCompany(Company::TRADERS)->count());
        $this->assertSame(1, Transaction::ofCompany(Company::TRADERS)->count());
    }
}
