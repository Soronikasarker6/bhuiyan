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
