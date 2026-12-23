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

    public function test_cheque_details_are_optional_and_only_kept_for_cheques(): void
    {
        // Optional: a cheque receipt saves without them, stored as "not given".
        $this->receipt(['method' => 'cheque'])->assertCreated()
            ->assertJson(['method' => 'cheque', 'bank_name' => null, 'cheque_no' => null, 'cheque_date' => null]);
        $this->receipt(['method' => 'cheque', 'bank_name' => '  ', 'cheque_no' => '', 'cheque_date' => null])->assertCreated()
            ->assertJson(['bank_name' => null, 'cheque_no' => null, 'cheque_date' => null]);
        // Given: kept as typed.
        $this->receipt(['method' => 'cheque', 'bank_name' => 'EBL', 'cheque_no' => 'CHQ-778', 'cheque_date' => '2026-12-10'])
            ->assertCreated()->assertJson(['bank_name' => 'EBL', 'cheque_no' => 'CHQ-778', 'cheque_date' => '2026-12-10']);
        // Still validated when given.
        $this->receipt(['method' => 'cheque', 'cheque_date' => 'not a date'])->assertStatus(422)->assertJsonValidationErrors('cheque_date');
        $this->receipt(['method' => 'cheque', 'bank_name' => str_repeat('B', 121)])->assertStatus(422)->assertJsonValidationErrors('bank_name');
        // Never kept on cash.
        $this->receipt(['bank_name' => 'EBL', 'cheque_no' => 'X'])->assertCreated()->assertJsonPath('cheque_no', null);
        $this->receipt(['amount' => 0])->assertStatus(422);
    }

    public function test_a_cheque_without_details_posts_bounces_and_can_get_details_later(): void
    {
        $id = $this->receipt(['method' => 'cheque', 'amount' => 4000])->assertCreated()->json('id');
        $payment = $this->traders(fn () => CustomerTransaction::where('type', 'payment')->latest('id')->firstOrFail());
        $this->assertStringNotContainsString(',', $payment->description);   // no empty "cheque , " text

        // Details added later on the pending receipt, then cleared again.
        $edit = ['date' => '2026-12-07', 'amount' => 4000, 'method' => 'cheque'];
        $this->putJson("/api/traders/money-receipts/{$id}", $edit + ['bank_name' => 'EBL', 'cheque_no' => 'C-9', 'cheque_date' => '2026-12-08'])
            ->assertOk()->assertJson(['bank_name' => 'EBL', 'cheque_no' => 'C-9']);
        $this->putJson("/api/traders/money-receipts/{$id}", $edit + ['bank_name' => null, 'cheque_no' => null, 'cheque_date' => null])
            ->assertOk()->assertJson(['bank_name' => null, 'cheque_no' => null, 'cheque_date' => null]);

        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->bank->id, 'date' => '2026-12-09'])->assertOk();
        $cash = $this->traders(fn () => Transaction::where('trader_money_receipt_id', $id)->firstOrFail());
        $this->assertStringEndsWith('(cheque)', $cash->details);
        $this->assertEquals(4000, $cash->amount);

        $this->postJson("/api/traders/money-receipts/{$id}/bounce", ['reason' => 'Returned'])->assertOk()->assertJsonPath('status', 'bounced');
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

    // ------------------------------------------------------------ transport cost

    /** Live (not voided) ledger rows of the test customer, by type. */
    private function rows(string $type): \Illuminate\Support\Collection
    {
        return $this->traders(fn () => CustomerTransaction::where('customer_id', $this->customer->id)->where('type', $type)->get());
    }

    private function openingDue(float $due): void
    {
        $this->traders(fn () => CustomerTransaction::create([
            'customer_id' => $this->customer->id, 'date' => '2026-12-01', 'type' => 'opening_balance',
            'reference' => 'OPN-001', 'debit' => $due, 'credit' => 0,
        ]));
    }

    public function test_receipt_with_transport_charges_it_and_credits_the_grand_total(): void
    {
        $this->openingDue(80000);
        $r = $this->receipt(['amount' => 50000, 'transport_cost' => 2000])->assertCreated()
            ->assertJsonPath('transport_cost', 2000)->json();

        // One transport debit and one payment credit, both linked to the receipt.
        $charge = $this->rows('other')->sole();
        $payment = $this->rows('payment')->sole();
        $this->assertSame(2000.0, $charge->debit);
        $this->assertSame(0.0, $charge->credit);
        $this->assertSame(52000.0, $payment->credit);
        $this->assertSame($charge->id, $r['transport_charge_transaction_id']);
        $this->assertSame($payment->id, $r['customer_transaction_id']);
        $this->assertStringContainsString($r['receipt_no'], $charge->description);

        // Due drops by the receipt amount only: 80,000 − 50,000.
        $this->assertSame(30000.0, $this->balance($this->customer->id));
        // Pending: nothing in Cash & Bank.
        $this->assertSame(0, $this->cashCount());

        // The ledger API shows both rows and the same balance.
        $ledger = $this->getJson("/api/traders/customers/{$this->customer->id}/ledger")->assertOk()->json();
        $this->assertSame(30000.0, (float) $ledger['totals']['balance']);
        $this->assertCount(3, $ledger['rows']);
    }

    public function test_transport_cost_is_optional_accepts_decimals_and_zero_means_none(): void
    {
        // Left out, blank, null or zero: no charge row, transport stored as null.
        foreach ([[], ['transport_cost' => ''], ['transport_cost' => null], ['transport_cost' => 0]] as $over) {
            $this->receipt($over)->assertCreated()->assertJsonPath('transport_cost', null)->assertJsonPath('transport_charge_transaction_id', null);
        }
        $this->assertCount(0, $this->rows('other'));
        $this->assertSame(-20000.0, $this->balance($this->customer->id));   // 4 × 5,000 advance

        $r = $this->receipt(['amount' => 1000.25, 'transport_cost' => 250.5])->assertCreated()->json();
        $this->assertSame(250.5, (float) $r['transport_cost']);
        $this->assertSame(250.5, $this->rows('other')->sole()->debit);
        $this->assertSame(1250.75, $this->traders(fn () => CustomerTransaction::findOrFail($r['customer_transaction_id'])->credit));
        $this->assertEqualsWithDelta(-21000.25, $this->balance($this->customer->id), 0.001);

        $this->receipt(['transport_cost' => -1])->assertStatus(422)->assertJsonValidationErrors('transport_cost');
        $this->receipt(['transport_cost' => 'abc'])->assertStatus(422)->assertJsonValidationErrors('transport_cost');
    }

    public function test_posting_deposits_the_grand_total_in_exactly_one_cash_in(): void
    {
        $id = $this->receipt(['amount' => 50000, 'transport_cost' => 2000])->json('id');
        $paymentId = $this->rows('payment')->sole()->id;

        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->cash->id, 'date' => '2026-12-09'])->assertOk()->assertJsonPath('status', 'posted');
        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->cash->id, 'date' => '2026-12-09'])->assertStatus(422);

        $cash = $this->traders(fn () => Transaction::sole());
        $this->assertSame(52000.0, (float) $cash->amount);
        $this->assertSame('in', $cash->direction);
        $this->assertSame($id, $cash->trader_money_receipt_id);
        $this->assertSame($paymentId, $cash->customer_transaction_id);
        // Posting changes nothing on the customer's side.
        $this->assertSame(-50000.0, $this->balance($this->customer->id));
        $this->assertCount(1, $this->rows('payment'));
        $this->assertCount(1, $this->rows('other'));
    }

    public function test_editing_adds_changes_and_clears_the_transport_charge_without_duplicates(): void
    {
        $id = $this->receipt(['amount' => 50000])->json('id');
        $edit = ['date' => '2026-12-08', 'amount' => 50000, 'method' => 'cash'];
        $this->assertCount(0, $this->rows('other'));

        // Zero → a value: the charge is written.
        $this->putJson("/api/traders/money-receipts/{$id}", $edit + ['transport_cost' => 2000])->assertOk()->assertJsonPath('transport_cost', 2000);
        $chargeId = $this->rows('other')->sole()->id;
        $this->assertSame(52000.0, $this->rows('payment')->sole()->credit);
        $this->assertSame(-50000.0, $this->balance($this->customer->id));

        // Changed, repeatedly: the same rows are updated in place.
        $this->putJson("/api/traders/money-receipts/{$id}", $edit + ['transport_cost' => 3500.5])->assertOk();
        $this->putJson("/api/traders/money-receipts/{$id}", array_merge($edit, ['amount' => 40000, 'transport_cost' => 1500]))->assertOk();
        $charge = $this->rows('other')->sole();
        $this->assertSame($chargeId, $charge->id);
        $this->assertSame(1500.0, $charge->debit);
        $this->assertSame('2026-12-08', $charge->date->toDateString());
        $this->assertSame(41500.0, $this->rows('payment')->sole()->credit);
        $this->assertSame(-40000.0, $this->balance($this->customer->id));

        // Left out of the edit: kept.
        $this->putJson("/api/traders/money-receipts/{$id}", array_merge($edit, ['amount' => 40000]))->assertOk()->assertJsonPath('transport_cost', 1500);
        $this->assertCount(1, $this->rows('other'));

        // A value → blank: the charge is voided, the payment back to the amount.
        $this->putJson("/api/traders/money-receipts/{$id}", array_merge($edit, ['amount' => 40000, 'transport_cost' => null]))->assertOk()
            ->assertJsonPath('transport_cost', null)->assertJsonPath('transport_charge_transaction_id', null);
        $this->assertCount(0, $this->rows('other'));
        $voided = $this->traders(fn () => CustomerTransaction::withTrashed()->findOrFail($chargeId));
        $this->assertTrue($voided->trashed());
        $this->assertStringContainsString('Transport cost removed', $voided->void_reason);
        $this->assertSame(40000.0, $this->rows('payment')->sole()->credit);
        $this->assertSame(-40000.0, $this->balance($this->customer->id));

        // Added again later: one fresh live charge, never two.
        $this->putJson("/api/traders/money-receipts/{$id}", array_merge($edit, ['amount' => 40000, 'transport_cost' => 800]))->assertOk();
        $this->assertCount(1, $this->rows('other'));
        $this->assertSame(-40000.0, $this->balance($this->customer->id));
        $this->assertSame(0, $this->cashCount());

        // The edits are in the receipt's audit history.
        $audit = $this->traders(fn () => \App\Models\AuditLog::where('entity_id', $id)->where('action', 'UPDATE')->latest('id')->firstOrFail());
        $this->assertStringContainsString('transport_cost', json_encode($audit->toArray()));
    }

    public function test_cancelling_a_pending_receipt_voids_the_payment_and_the_charge(): void
    {
        $this->openingDue(80000);
        $id = $this->receipt(['amount' => 50000, 'transport_cost' => 2000])->json('id');

        $this->postJson("/api/traders/money-receipts/{$id}/cancel", ['reason' => 'Entered twice'])->assertOk()->assertJsonPath('status', 'cancelled');
        $this->assertCount(0, $this->rows('payment'));
        $this->assertCount(0, $this->rows('other'));
        $this->assertSame(80000.0, $this->balance($this->customer->id));
        $this->assertSame(0, $this->cashCount());

        // Cancelling again does nothing more.
        $this->postJson("/api/traders/money-receipts/{$id}/cancel")->assertStatus(422);
        $this->assertSame(80000.0, $this->balance($this->customer->id));
    }

    public function test_bouncing_a_posted_cheque_reverses_payment_charge_and_cash_in(): void
    {
        $this->openingDue(80000);
        $id = $this->receipt([
            'amount' => 50000, 'transport_cost' => 2000, 'method' => 'cheque', 'bank_name' => 'Eastern Bank', 'cheque_no' => 'CHQ-9', 'cheque_date' => '2026-12-07',
        ])->json('id');
        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->bank->id, 'date' => '2026-12-09'])->assertOk();
        $this->assertSame(1, $this->cashCount());

        $this->postJson("/api/traders/money-receipts/{$id}/bounce", ['reason' => 'Insufficient funds'])->assertOk()->assertJsonPath('status', 'bounced');
        $this->assertCount(0, $this->rows('payment'));
        $this->assertCount(0, $this->rows('other'));
        $this->assertSame(0, $this->cashCount());
        $this->assertSame(80000.0, $this->balance($this->customer->id));
        $this->assertStringContainsString('Cheque bounced', $this->traders(fn () => CustomerTransaction::onlyTrashed()->where('type', 'other')->sole()->void_reason));
    }

    public function test_receipt_rows_cannot_be_changed_from_the_customer_ledger(): void
    {
        $r = $this->receipt(['amount' => 50000, 'transport_cost' => 2000])->json();
        $base = "/api/traders/customers/{$this->customer->id}/payments";

        $this->putJson("{$base}/{$r['customer_transaction_id']}", ['date' => '2026-12-07', 'amount' => 1])->assertStatus(422);
        $this->deleteJson("{$base}/{$r['customer_transaction_id']}")->assertStatus(422);
        // The charge is not a payment, so the payment endpoints don't touch it.
        $this->deleteJson("{$base}/{$r['transport_charge_transaction_id']}")->assertNotFound();
        $this->assertSame(-50000.0, $this->balance($this->customer->id));
    }

    public function test_receipts_saved_before_transport_cost_keep_their_figures(): void
    {
        // A receipt saved before this feature: no transport columns set.
        $id = $this->receipt(['amount' => 7000])->json('id');
        $this->traders(fn () => TraderMoneyReceipt::whereKey($id)->update(['transport_cost' => null, 'transport_charge_transaction_id' => null]));

        $row = collect($this->getJson('/api/traders/bootstrap')->assertOk()->json('moneyReceipts'))->firstWhere('id', $id);
        $this->assertNull($row['transport_cost']);

        // Edited without the field (an older screen): still no charge, same credit.
        $this->putJson("/api/traders/money-receipts/{$id}", ['date' => '2026-12-07', 'amount' => 7000, 'method' => 'cash'])->assertOk()->assertJsonPath('transport_cost', null);
        $this->assertCount(0, $this->rows('other'));
        $this->postJson("/api/traders/money-receipts/{$id}/post", ['account_id' => $this->cash->id, 'date' => '2026-12-09'])->assertOk();
        $this->assertSame(7000.0, (float) $this->traders(fn () => Transaction::sole()->amount));
        $this->assertSame(-7000.0, $this->balance($this->customer->id));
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
