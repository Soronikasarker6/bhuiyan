<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\AuditLog;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\Product;
use App\Models\TraderExport;
use App\Models\Transaction;
use App\Models\User;
use App\Support\Company;
use App\Support\CompanyContext;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\ActsInEachBusiness;
use Tests\TestCase;

/**
 * Bhuiyan Traders: an export's transportation cost is charged to the
 * customer as its own ledger debit, beside the product debit.
 *
 * Products ৳9 + transportation ৳4 → the customer owes ৳13, on two rows:
 *   TRD-…  Export TRD-…                   ৳9
 *   TRD-…  Transportation Cost — TRD-…    ৳4
 * Kept in step on every edit (never duplicated), voided with the invoice,
 * never a Cash & Bank entry. "Paid now" may cover the grand total.
 * Invoices recorded before this rule are never charged by an edit.
 */
class TradersExportTransportChargeTest extends TestCase
{
    use ActsInEachBusiness, RefreshDatabase;

    private Account $cash;

    private Customer $customer;

    private Product $product;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);

        [$this->cash, $this->customer, $this->product] = $this->traders(fn () => [
            Account::where('system', true)->firstOrFail(),
            Customer::create(['name' => 'Karim Builders']),
            Product::where('code', 'TR-34')->firstOrFail(),
        ]);

        $admin = User::factory()->create();
        $admin->assignRole('Admin');
        Sanctum::actingAs($admin, [], 'sanctum');
    }

    private function traders(callable $fn): mixed
    {
        return app(CompanyContext::class)->run(Company::TRADERS, $fn);
    }

    /** 3 TON × ৳3 = a ৳9 product total. */
    private function payload(array $over = []): array
    {
        return array_merge([
            'date' => '2026-12-02', 'customer_id' => $this->customer->id,
            'items' => [['product_id' => $this->product->id, 'unit' => 'ton', 'ton' => 3, 'rate' => 3]],
        ], $over);
    }

    private function export(array $over = [])
    {
        return $this->postJson('/api/traders/exports', $this->payload($over));
    }

    private function edit(int $id, array $over = [])
    {
        return $this->putJson("/api/traders/exports/{$id}", $this->payload($over));
    }

    private function due(Customer $customer): float
    {
        return $this->traders(fn () => round((float) CustomerTransaction::where('customer_id', $customer->id)->sum('debit')
            - (float) CustomerTransaction::where('customer_id', $customer->id)->sum('credit'), 2));
    }

    /** @return Collection<int, CustomerTransaction> */
    private function transportRows(int $exportId, bool $withVoided = false)
    {
        return $this->traders(fn () => CustomerTransaction::query()
            ->when($withVoided, fn ($q) => $q->withTrashed())
            ->where('trader_export_id', $exportId)->where('type', 'other')->orderBy('id')->get());
    }

    private function cashCount(): int
    {
        return $this->traders(fn () => Transaction::count());
    }

    // ------------------------------------------------------------ create

    public function test_export_with_transport_has_two_separate_debits_and_the_customer_owes_the_grand_total(): void
    {
        $res = $this->export(['transport_cost' => 4])->assertCreated()
            ->assertJson(['total' => 9, 'transport_cost' => 4, 'transport_charged' => true]);
        $id = $res->json('id');
        $invoice = $res->json('invoice_no');

        $rows = $this->traders(fn () => CustomerTransaction::where('trader_export_id', $id)->orderBy('id')->get());
        $this->assertSame(
            [['sale', $invoice, "Export {$invoice}", 9.0], ['other', $invoice, "Transportation Cost — {$invoice}", 4.0]],
            $rows->map(fn ($r) => [$r->type, $r->reference, $r->description, (float) $r->debit])->all(),
        );
        $this->assertSame('2026-12-02', $rows[1]->date->toDateString());
        $this->assertEqualsWithDelta(13, $this->due($this->customer), 0.001);
        // Charging transportation is not money received: no Cash & Bank entry.
        $this->assertSame(0, $this->cashCount());

        // The customer's ledger shows both, each moving the running balance.
        $ledger = $this->getJson("/api/traders/customers/{$this->customer->id}/ledger")->assertOk();
        $chronological = array_reverse($ledger->json('rows'));
        $this->assertSame([9.0, 13.0], array_map(fn ($r) => (float) $r['balance'], $chronological));
        $this->assertEqualsWithDelta(13, $ledger->json('totals.balance'), 0.001);
        $this->assertEqualsWithDelta(13, $ledger->json('totals.total_due'), 0.001);
    }

    public function test_export_without_transport_has_only_the_product_debit(): void
    {
        foreach ([[], ['transport_cost' => null], ['transport_cost' => ''], ['transport_cost' => 0]] as $over) {
            $id = $this->export($over)->assertCreated()->assertJsonPath('transport_charged', false)->json('id');
            $this->assertSame(['sale'], $this->traders(fn () => CustomerTransaction::where('trader_export_id', $id)->pluck('type')->all()));
        }
        $this->assertEqualsWithDelta(36, $this->due($this->customer), 0.001); // 4 × ৳9
    }

    // ------------------------------------------------------------ edit

    public function test_increasing_or_decreasing_transport_updates_the_same_debit(): void
    {
        $id = $this->export(['transport_cost' => 4])->json('id');
        $rowId = $this->transportRows($id)->sole()->id;

        $this->edit($id, ['transport_cost' => 6.5])->assertOk()->assertJsonPath('transport_charged', true);
        $this->assertSame([$rowId], $this->transportRows($id, true)->pluck('id')->all());
        $this->assertEqualsWithDelta(6.5, $this->transportRows($id)->sole()->debit, 0.001);
        $this->assertEqualsWithDelta(15.5, $this->due($this->customer), 0.001);

        $this->edit($id, ['transport_cost' => 2])->assertOk();
        $this->assertSame([$rowId], $this->transportRows($id, true)->pluck('id')->all());
        $this->assertEqualsWithDelta(11, $this->due($this->customer), 0.001);

        // The change is in the audit history.
        $audit = $this->traders(fn () => AuditLog::where('entity_type', 'TraderExport')->where('entity_id', (string) $id)->where('action', 'UPDATE')->latest('id')->firstOrFail());
        $this->assertEqualsWithDelta(6.5, $audit->before_data['transport_cost'], 0.001);
        $this->assertEqualsWithDelta(2, $audit->after_data['transport_cost'], 0.001);
    }

    public function test_an_edit_that_leaves_transport_out_keeps_it_charged(): void
    {
        $id = $this->export(['transport_cost' => 4])->json('id');
        $rowId = $this->transportRows($id)->sole()->id;

        $this->edit($id, ['notes' => 'Delivered'])->assertOk()->assertJson(['transport_cost' => 4, 'transport_charged' => true]);
        $this->assertSame([$rowId], $this->transportRows($id, true)->pluck('id')->all());
        $this->assertEqualsWithDelta(13, $this->due($this->customer), 0.001);
    }

    public function test_removing_transport_voids_its_debit_and_adding_it_back_writes_a_new_one(): void
    {
        $id = $this->export(['transport_cost' => 4])->json('id');
        $first = $this->transportRows($id)->sole()->id;

        $this->edit($id, ['transport_cost' => null, 'reason' => 'No truck needed'])->assertOk()->assertJsonPath('transport_charged', false);
        $this->assertCount(0, $this->transportRows($id));
        $voided = $this->traders(fn () => CustomerTransaction::withTrashed()->findOrFail($first));
        $this->assertNotNull($voided->deleted_at);
        $this->assertSame('No truck needed', $voided->void_reason);
        $this->assertNotNull($voided->voided_by_user_id);
        $this->assertEqualsWithDelta(9, $this->due($this->customer), 0.001);

        // Zero is no charge either.
        $this->edit($id, ['transport_cost' => 0])->assertOk();
        $this->assertCount(0, $this->transportRows($id));

        $this->edit($id, ['transport_cost' => 5])->assertOk()->assertJsonPath('transport_charged', true);
        $rows = $this->transportRows($id, true);
        $this->assertCount(2, $rows); // the voided one stays in history
        $this->assertCount(1, $this->transportRows($id));
        $this->assertNotSame($first, $this->transportRows($id)->sole()->id);
        $this->assertEqualsWithDelta(14, $this->due($this->customer), 0.001);
    }

    public function test_many_edits_never_duplicate_the_transport_debit(): void
    {
        $id = $this->export(['transport_cost' => 4])->json('id');
        foreach ([['transport_cost' => 4], ['date' => '2026-12-03'], ['transport_cost' => 7], ['items' => [['product_id' => $this->product->id, 'unit' => 'ton', 'ton' => 5, 'rate' => 3]]], ['transport_cost' => 7]] as $over) {
            $this->edit($id, $over)->assertOk();
        }

        $this->assertCount(1, $this->transportRows($id, true));
        $row = $this->transportRows($id)->sole();
        $this->assertSame('2026-12-02', $row->date->toDateString()); // the last edit's date
        $this->assertEqualsWithDelta(7, $row->debit, 0.001);
        $this->assertEqualsWithDelta(16, $this->due($this->customer), 0.001); // the last edit: ৳9 + ৳7
    }

    public function test_moving_an_export_to_another_customer_moves_both_debits(): void
    {
        $other = $this->traders(fn () => Customer::create(['name' => 'Rahim Traders']));
        $id = $this->export(['transport_cost' => 4, 'paid_amount' => 5, 'paid_account_id' => $this->cash->id])->json('id');

        $this->edit($id, ['customer_id' => $other->id, 'transport_cost' => 4, 'paid_amount' => 5, 'paid_account_id' => $this->cash->id])->assertOk();

        $this->assertEqualsWithDelta(0, $this->due($this->customer), 0.001);
        $this->assertEqualsWithDelta(8, $this->due($other), 0.001);
        $this->assertSame($other->id, $this->transportRows($id)->sole()->customer_id);
        $this->assertCount(1, $this->transportRows($id, true));
    }

    // ------------------------------------------------------------ paid now

    public function test_paid_now_can_cover_the_grand_total_with_one_payment_and_one_cash_in(): void
    {
        $id = $this->export(['transport_cost' => 4, 'paid_amount' => 13, 'paid_account_id' => $this->cash->id])->assertCreated()
            ->assertJsonPath('paid_amount', 13)->json('id');

        $rows = $this->traders(fn () => CustomerTransaction::where('trader_export_id', $id)->orderBy('id')->get());
        $this->assertSame([['sale', 9.0, 0.0], ['other', 4.0, 0.0], ['payment', 0.0, 13.0]], $rows->map(fn ($r) => [$r->type, (float) $r->debit, (float) $r->credit])->all());
        $this->assertEqualsWithDelta(0, $this->due($this->customer), 0.001);
        $this->assertSame(1, $this->cashCount());
        $this->assertEqualsWithDelta(13, $this->traders(fn () => (float) Transaction::sum('amount')), 0.001);
    }

    public function test_partial_payment_and_unpaid_exports(): void
    {
        $this->export(['transport_cost' => 4, 'paid_amount' => 5, 'paid_account_id' => $this->cash->id])->assertCreated();
        $this->assertEqualsWithDelta(8, $this->due($this->customer), 0.001);
        $this->assertEqualsWithDelta(5, $this->traders(fn () => (float) Transaction::sum('amount')), 0.001);

        $this->export(['transport_cost' => 4])->assertCreated();
        $this->assertEqualsWithDelta(21, $this->due($this->customer), 0.001);
        $this->assertSame(1, $this->cashCount());
    }

    public function test_paid_now_above_the_grand_total_is_refused_and_writes_nothing(): void
    {
        $this->export(['transport_cost' => 4, 'paid_amount' => 13.01, 'paid_account_id' => $this->cash->id])
            ->assertUnprocessable()->assertJsonPath('message', 'Paid now cannot be more than the grand total (products + transportation cost).');
        $this->export(['paid_amount' => 9.01, 'paid_account_id' => $this->cash->id])
            ->assertUnprocessable()->assertJsonPath('message', 'Paid now cannot be more than the invoice total.');
        $this->assertSame(0, $this->traders(fn () => CustomerTransaction::withTrashed()->count()));
        $this->assertSame(0, $this->traders(fn () => TraderExport::withTrashed()->count()));

        // Removing the transportation below what was already paid is refused too, and changes nothing.
        $id = $this->export(['transport_cost' => 4, 'paid_amount' => 13, 'paid_account_id' => $this->cash->id])->json('id');
        $this->edit($id, ['transport_cost' => null, 'paid_amount' => 13, 'paid_account_id' => $this->cash->id])->assertUnprocessable();
        $this->assertCount(1, $this->transportRows($id));
        $this->assertEqualsWithDelta(4, $this->traders(fn () => TraderExport::findOrFail($id)->transport_cost), 0.001);
        $this->assertEqualsWithDelta(0, $this->due($this->customer), 0.001);
    }

    // ------------------------------------------------------------ existing balances

    public function test_existing_advance_covers_the_new_debits(): void
    {
        $this->postJson("/api/traders/customers/{$this->customer->id}/payments", ['date' => '2026-12-01', 'amount' => 20, 'account_id' => $this->cash->id])->assertCreated();
        $this->assertEqualsWithDelta(-20, $this->due($this->customer), 0.001);

        $this->export(['transport_cost' => 4])->assertCreated();

        $this->assertEqualsWithDelta(-7, $this->due($this->customer), 0.001); // ৳7 advance left
        $totals = $this->getJson("/api/traders/customers/{$this->customer->id}/ledger")->json('totals');
        $this->assertEqualsWithDelta(7, $totals['available_advance'], 0.001);
        $this->assertEqualsWithDelta(0, $totals['total_due'], 0.001);
    }

    public function test_existing_due_and_running_balance(): void
    {
        $customer = $this->traders(fn () => Customer::findOrFail(
            $this->postJson('/api/traders/customers', ['name' => 'Opening Due Ltd', 'opening_balance' => 60, 'opening_balance_date' => '2026-12-01'])->assertCreated()->json('id'),
        ));
        $this->export(['customer_id' => $customer->id, 'transport_cost' => 4])->assertCreated();
        $this->postJson("/api/traders/customers/{$customer->id}/payments", ['date' => '2026-12-03', 'amount' => 50, 'account_id' => $this->cash->id])->assertCreated();

        $rows = array_reverse($this->getJson("/api/traders/customers/{$customer->id}/ledger")->assertOk()->json('rows'));
        $this->assertSame(
            [['opening_balance', 60.0], ['sale', 69.0], ['other', 73.0], ['payment', 23.0]],
            array_map(fn ($r) => [$r['type'], (float) $r['balance']], $rows),
        );
    }

    // ------------------------------------------------------------ cancel

    public function test_cancelling_an_export_voids_both_debits_and_its_payment(): void
    {
        $id = $this->export(['transport_cost' => 4, 'paid_amount' => 5, 'paid_account_id' => $this->cash->id])->json('id');

        $this->deleteJson("/api/traders/exports/{$id}", ['reason' => 'Order cancelled'])->assertNoContent();

        $this->assertSoftDeleted('trader_exports', ['id' => $id]);
        $this->assertSame(0, $this->traders(fn () => CustomerTransaction::where('trader_export_id', $id)->count()));
        $voided = $this->traders(fn () => CustomerTransaction::onlyTrashed()->where('trader_export_id', $id)->orderBy('id')->get());
        $this->assertSame(['sale', 'other', 'payment'], $voided->pluck('type')->all());
        $this->assertSame('Order cancelled', $voided->firstWhere('type', 'other')->void_reason);
        $this->assertEqualsWithDelta(0, $this->due($this->customer), 0.001);
        $this->assertSame(0, $this->cashCount());
    }

    public function test_a_cancelled_export_cannot_be_cancelled_or_edited_again(): void
    {
        $id = $this->export(['transport_cost' => 4])->json('id');
        $this->deleteJson("/api/traders/exports/{$id}")->assertNoContent();

        $this->deleteJson("/api/traders/exports/{$id}")->assertNotFound();
        $this->edit($id, ['transport_cost' => 6])->assertNotFound();
        $this->assertCount(1, $this->transportRows($id, true));
        $this->assertEqualsWithDelta(0, $this->due($this->customer), 0.001);
    }

    public function test_raising_paid_now_above_the_product_total_keeps_one_payment_and_one_cash_in(): void
    {
        $id = $this->export(['transport_cost' => 4, 'paid_amount' => 5, 'paid_account_id' => $this->cash->id])->json('id');
        $payment = $this->traders(fn () => CustomerTransaction::where('trader_export_id', $id)->where('type', 'payment')->sole());

        $this->edit($id, ['transport_cost' => 4, 'paid_amount' => 13, 'paid_account_id' => $this->cash->id])->assertOk()->assertJsonPath('paid_amount', 13);

        $payments = $this->traders(fn () => CustomerTransaction::withTrashed()->where('trader_export_id', $id)->where('type', 'payment')->get());
        $this->assertSame([$payment->id], $payments->pluck('id')->all());
        $this->assertEqualsWithDelta(13, $payments->sole()->credit, 0.001);
        $this->assertSame(1, $this->cashCount());
        $this->assertEqualsWithDelta(13, $this->traders(fn () => (float) Transaction::sum('amount')), 0.001);
        $this->assertEqualsWithDelta(0, $this->due($this->customer), 0.001);
    }

    public function test_the_bootstrap_says_whether_each_export_transport_is_charged(): void
    {
        $charged = $this->export(['transport_cost' => 4])->json('id');
        $plain = $this->export()->json('id');

        $exports = collect($this->getJson('/api/traders/bootstrap')->assertOk()->json('exports'))->keyBy('id');

        $this->assertTrue($exports[$charged]['transport_charged']);
        $this->assertFalse($exports[$plain]['transport_charged']);
        $this->assertArrayNotHasKey('ledger_entries', $exports[$charged]);
    }

    // ------------------------------------------------------------ invoices saved before this change

    public function test_an_older_invoice_is_charged_when_it_is_next_saved(): void
    {
        // Saved before transportation was charged: the cost recorded, nothing on the ledger.
        $id = $this->export()->json('id');
        DB::table('trader_exports')->where('id', $id)->update(['transport_cost' => 4]);
        $this->getJson('/api/traders/exports')->assertOk()->assertJsonPath('0.transport_charged', false);
        $this->assertEqualsWithDelta(9, $this->due($this->customer), 0.001);

        // The next save charges it, once.
        $this->edit($id, ['transport_cost' => 4, 'paid_amount' => 5, 'paid_account_id' => $this->cash->id])->assertOk()
            ->assertJson(['total' => 9, 'transport_cost' => 4, 'transport_charged' => true, 'paid_amount' => 5]);
        $this->edit($id, ['transport_cost' => 4, 'paid_amount' => 5, 'paid_account_id' => $this->cash->id])->assertOk();
        $this->assertCount(1, $this->transportRows($id));
        $this->assertEqualsWithDelta(8, $this->due($this->customer), 0.001);
    }

    // ------------------------------------------------------------ isolation

    public function test_transport_debits_stay_in_bhuiyan_traders_books(): void
    {
        $this->export(['transport_cost' => 4, 'paid_amount' => 2, 'paid_account_id' => $this->cash->id])->assertCreated();

        $app = $this->getJson('/api/app-data')->assertOk()->json();
        $this->assertSame([], $app['customerTransactions']);
        $this->assertSame([], $app['transactions']);
        $this->assertSame(0, CustomerTransaction::count()); // Industry's books (console default)
        $this->assertSame(['traders'], $this->traders(fn () => CustomerTransaction::pluck('company')->unique()->values()->all()));
    }

    public function test_a_money_receipt_transport_charge_is_left_alone_by_export_edits(): void
    {
        $receipt = $this->postJson('/api/traders/money-receipts', [
            'date' => '2026-12-05', 'customer_id' => $this->customer->id, 'amount' => 5, 'transport_cost' => 2, 'method' => 'cash',
        ])->assertCreated();
        $chargeId = $receipt->json('transport_charge_transaction_id');
        $id = $this->export(['transport_cost' => 4])->json('id');

        $this->edit($id, ['transport_cost' => null])->assertOk();
        $this->deleteJson("/api/traders/exports/{$id}")->assertNoContent();

        $charge = $this->traders(fn () => CustomerTransaction::findOrFail($chargeId));
        $this->assertNull($charge->trader_export_id);
        $this->assertEqualsWithDelta(2, $charge->debit, 0.001);
        // Receipt: −5 net (2 charge − 7 credit); the export is gone.
        $this->assertEqualsWithDelta(-5, $this->due($this->customer), 0.001);
    }
}
