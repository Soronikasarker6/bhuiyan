<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\TraderMoneyReceipt;
use App\Models\Transaction;
use App\Models\User;
use App\Support\Company;
use App\Support\CompanyContext;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\ActsInEachBusiness;
use Tests\TestCase;

/** Opening balances and Money Receipts in Bhuiyan Traders' books. */
class TradersMoneyReceiptTest extends TestCase
{
    use RefreshDatabase, ActsInEachBusiness;

    private Account $cash;

    private Account $bank;

    private Customer $customer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);
        [$this->cash, $this->bank, $this->customer] = $this->traders(fn () => [
            Account::where('system', true)->firstOrFail(),
            Account::create(['name' => 'Traders Bank', 'kind' => 'bank']),
            Customer::create(['name' => 'Karim Builders']),
        ]);
        $admin = User::factory()->create();
        $admin->assignRole('Admin');
        Sanctum::actingAs($admin, [], 'sanctum');
    }

    private function traders(callable $fn): mixed
    {
        return app(CompanyContext::class)->run(Company::TRADERS, $fn);
    }

    private function balance(int $customerId): float
    {
        return $this->traders(fn () => (float) CustomerTransaction::where('customer_id', $customerId)->sum('debit')
            - (float) CustomerTransaction::where('customer_id', $customerId)->sum('credit'));
    }

    private function cashCount(): int
    {
        return $this->traders(fn () => Transaction::count());
    }

    private function receipt(array $over = [])
    {
        return $this->postJson('/api/traders/money-receipts', array_merge([
            'date' => '2026-12-07', 'customer_id' => $this->customer->id, 'amount' => 5000, 'method' => 'cash', 'description' => 'Advance for next load',
        ], $over));
    }

    // ------------------------------------------------------------ opening balance

    public function test_opening_due_is_a_dated_ledger_entry(): void
    {
        $id = $this->postJson('/api/traders/customers', [
            'name' => 'Old Customer', 'opening_balance' => 12000, 'opening_balance_type' => 'due',
            'opening_balance_date' => '2026-01-01', 'opening_balance_note' => 'From old book',
        ])->assertCreated()->json('id');

        $row = $this->traders(fn () => CustomerTransaction::where('customer_id', $id)->sole());
        $this->assertSame('opening_balance', $row->type);
        $this->assertSame('2026-01-01', $row->date->toDateString());
        $this->assertSame(12000.0, $row->debit);
        $this->assertStringContainsString('From old book', $row->description);
        $this->assertSame(12000.0, $this->balance($id));

        $ledger = $this->getJson("/api/traders/customers/{$id}/ledger")->assertOk()->json();
        $this->assertSame(12000, (int) (collect($ledger['rows'] ?? $ledger)->first()['balance'] ?? 0));
    }

    public function test_opening_advance_is_a_credit_and_amount_sign_is_ignored(): void
    {
        $id = $this->postJson('/api/traders/customers', ['name' => 'Paid Ahead', 'opening_balance' => -3000, 'opening_balance_type' => 'advance'])
            ->assertCreated()->json('id');
        $this->assertSame(-3000.0, $this->balance($id));

        $none = $this->postJson('/api/traders/customers', ['name' => 'Fresh'])->assertCreated()->json('id');
        $this->assertSame(0, $this->traders(fn () => CustomerTransaction::where('customer_id', $none)->count()));

        // The opening balance can't be added again by editing.
        $this->putJson("/api/traders/customers/{$id}", ['name' => 'Paid Ahead', 'opening_balance' => 9999, 'opening_balance_type' => 'due'])->assertOk();
        $this->assertSame(1, $this->traders(fn () => CustomerTransaction::where('customer_id', $id)->where('type', 'opening_balance')->count()));
        $this->assertSame(-3000.0, $this->balance($id));
    }

    // ------------------------------------------------------------ money receipts

    public function test_cash_receipt_credits_the_customer_but_not_cash_and_bank(): void
    {
        $before = $this->cashCount();
        $r = $this->receipt()->assertCreated()->assertJsonPath('status', 'pending')->assertJsonPath('receipt_no', 'MR-2026-001')->json();

        $this->assertSame(-5000.0, $this->balance($this->customer->id));          // advance recorded now
        $this->assertSame($before, $this->cashCount());                           // no Cash & Bank row
        $this->assertSame(1, $this->traders(fn () => CustomerTransaction::where('type', 'payment')->count()));
        $this->assertSame('MR-2026-002', $this->receipt()->json('receipt_no'));
        $this->assertNotNull($r['customer_transaction_id']);
    }

    public function test_cheque_receipt_needs_cheque_details_which_are_only_kept_for_cheques(): void
    {
        $this->receipt(['method' => 'cheque'])->assertStatus(422)->assertJsonValidationErrors(['bank_name', 'cheque_no', 'cheque_date']);
        $this->receipt(['method' => 'cheque', 'bank_name' => 'EBL', 'cheque_no' => 'CHQ-778', 'cheque_date' => '2026-12-10'])
            ->assertCreated()->assertJsonPath('cheque_no', 'CHQ-778');
        $this->receipt(['bank_name' => 'EBL', 'cheque_no' => 'X'])->assertCreated()->assertJsonPath('cheque_no', null);
        $this->receipt(['amount' => 0])->assertStatus(422);
    }

    public function test_posting_writes_one_cash_row_on_the_same_payment_and_only_once(): void
    {
        $id = $this->receipt()->json('id');
        $before = $this->cashCount();

        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->bank->id, 'date' => '2026-12-09'])
            ->assertOk()->assertJsonPath('status', 'posted');

        $cash = $this->traders(fn () => Transaction::where('trader_money_receipt_id', $id)->sole());
        $this->assertSame($before + 1, $this->cashCount());
        $this->assertSame('in', $cash->direction);
        $this->assertSame(5000.0, (float) $cash->amount);
        $this->assertSame($this->bank->id, $cash->account_id);
        $payment = $this->traders(fn () => TraderMoneyReceipt::find($id)->customer_transaction_id);
        $this->assertSame($payment, $cash->customer_transaction_id);
        // Still exactly one customer payment, balance unchanged by posting.
        $this->assertSame(1, $this->traders(fn () => CustomerTransaction::where('type', 'payment')->count()));
        $this->assertSame(-5000.0, $this->balance($this->customer->id));

        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->cash->id, 'date' => '2026-12-09'])->assertStatus(422);
        $this->assertSame($before + 1, $this->cashCount());

        // The cash row can't be edited/voided around the receipt, nor the payment.
        $this->deleteJson("/api/traders/transactions/{$cash->id}")->assertStatus(422);
        $this->putJson("/api/traders/customers/{$this->customer->id}/payments/{$payment}", ['date' => '2026-12-07', 'amount' => 1])->assertStatus(422);
        $this->deleteJson("/api/traders/customers/{$this->customer->id}/payments/{$payment}")->assertStatus(422);
    }

    public function test_bounced_cheque_reverses_the_payment_and_the_posted_cash(): void
    {
        $id = $this->receipt(['method' => 'cheque', 'bank_name' => 'EBL', 'cheque_no' => 'C-1', 'cheque_date' => '2026-12-08'])->json('id');
        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->bank->id, 'date' => '2026-12-09'])->assertOk();

        $this->postJson("/api/traders/money-receipts/{$id}/bounce", ['reason' => 'Insufficient funds'])->assertOk()->assertJsonPath('status', 'bounced');

        $this->assertSame(0.0, $this->balance($this->customer->id));
        $this->assertSame(0, $this->traders(fn () => Transaction::where('trader_money_receipt_id', $id)->count()));
        $this->assertSame(1, $this->traders(fn () => Transaction::withTrashed()->where('trader_money_receipt_id', $id)->count()));
        $this->assertSame('Insufficient funds', $this->traders(fn () => TraderMoneyReceipt::find($id)->status_reason));

        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->bank->id, 'date' => '2026-12-09'])->assertStatus(422);
        $this->postJson("/api/traders/money-receipts/{$id}/cancel")->assertStatus(422);
    }

    public function test_cancelling_a_pending_receipt_and_cash_cannot_bounce(): void
    {
        $id = $this->receipt()->json('id');
        $this->postJson("/api/traders/money-receipts/{$id}/bounce")->assertStatus(422);
        $this->postJson("/api/traders/money-receipts/{$id}/cancel", ['reason' => 'Entered twice'])->assertOk()->assertJsonPath('status', 'cancelled');
        $this->assertSame(0.0, $this->balance($this->customer->id));
        $this->assertTrue($this->traders(fn () => TraderMoneyReceipt::whereKey($id)->exists()));
    }

    public function test_editing_only_while_pending_keeps_the_payment_in_step(): void
    {
        $id = $this->receipt()->json('id');
        $this->putJson("/api/traders/money-receipts/{$id}", ['date' => '2026-12-08', 'amount' => 7000, 'method' => 'cash'])->assertOk();
        $this->assertSame(-7000.0, $this->balance($this->customer->id));
        $this->assertSame(1, $this->traders(fn () => CustomerTransaction::where('type', 'payment')->count()));

        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->cash->id, 'date' => '2026-12-09'])->assertOk();
        $this->putJson("/api/traders/money-receipts/{$id}", ['date' => '2026-12-08', 'amount' => 1, 'method' => 'cash'])->assertStatus(422);
    }

    public function test_receipts_are_traders_only_and_need_permissions(): void
    {
        $id = $this->receipt()->json('id');
        $this->assertSame(1, count($this->getJson('/api/traders/bootstrap')->json('moneyReceipts')));

        $staff = User::factory()->create();
        $staff->assignRole('Staff');
        Sanctum::actingAs($staff, [], 'sanctum');
        $this->getJson('/api/traders/money-receipts')->assertOk();
        $this->receipt()->assertCreated();
        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->cash->id, 'date' => '2026-12-09'])->assertForbidden();
        $this->postJson("/api/traders/money-receipts/{$id}/cancel")->assertForbidden();

        // An Industry customer can't receive a Traders receipt.
        $industryCustomer = Customer::create(['name' => 'Industry Co']);
        $this->receipt(['customer_id' => $industryCustomer->id])->assertStatus(422);
    }

    public function test_new_imports_get_a_reference_number(): void
    {
        $product = $this->traders(fn () => \App\Models\Product::firstOrFail());
        $no = $this->postJson('/api/traders/imports', [
            'date' => '2026-12-01', 'boat_name' => 'MV Tori', 'product_id' => $product->id, 'unit' => 'ton', 'ton' => 10, 'price_per_ton' => 100,
        ])->assertCreated()->json('reference_no');
        $this->assertSame('IMP-2026-001', $no);
    }
}
