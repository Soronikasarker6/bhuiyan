<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\Product;
use App\Models\TraderExport;
use App\Models\TraderImport;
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

/**
 * Bhuiyan Traders Import and Export, against the confirmed rules:
 *  - one billed unit per import/line; total = quantity × that unit's price;
 *  - the other unit is an estimate (1 TON ≈ 25 Feet, configurable) unless an
 *    actual measurement was entered — never silently overwritten, never added
 *    to actual quantities;
 *  - import "paid now" → Traders Cash Out; export → customer due, optional
 *    "paid now" → customer payment + Traders Cash In;
 *  - nothing reaches Bhuiyan Industry.
 */
class TradersImportExportTest extends TestCase
{
    use RefreshDatabase, ActsInEachBusiness;

    private Account $cash;

    private Account $bank;

    private Customer $customer;

    private Product $p34;

    private Product $dust;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);

        [$this->cash, $this->bank, $this->customer, $this->p34, $this->dust] = $this->traders(fn () => [
            Account::where('system', true)->firstOrFail(),
            Account::create(['name' => 'Traders Bank', 'kind' => 'bank']),
            Customer::create(['name' => 'Karim Builders']),
            Product::where('code', 'TR-34')->firstOrFail(),
            Product::where('code', 'TR-DUST')->firstOrFail(),
        ]);

        $admin = User::factory()->create();
        $admin->assignRole('Admin');
        Sanctum::actingAs($admin, [], 'sanctum');
    }

    private function traders(callable $fn): mixed
    {
        return app(CompanyContext::class)->run(Company::TRADERS, $fn);
    }

    private function import(array $over = [])
    {
        return $this->postJson('/api/traders/imports', array_merge([
            'date' => '2026-12-01', 'boat_name' => 'MV Sonar Tori', 'product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 120,
            'price_per_ton' => 2500, 'price_per_feet' => 90,
        ], $over));
    }

    private function export(array $over = [], ?array $items = null)
    {
        return $this->postJson('/api/traders/exports', array_merge([
            'date' => '2026-12-02', 'customer_id' => $this->customer->id,
            'items' => $items ?? [
                ['product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 10, 'rate' => 3000],
                ['product_id' => $this->dust->id, 'unit' => 'feet', 'feet' => 200, 'rate' => 120],
            ],
        ], $over));
    }

    private function due(Customer $customer): float
    {
        return $this->traders(fn () => (float) CustomerTransaction::where('customer_id', $customer->id)->sum('debit')
            - (float) CustomerTransaction::where('customer_id', $customer->id)->sum('credit'));
    }

    // ------------------------------------------------------------------ Import

    public function test_traders_product_can_be_deleted_only_when_unused(): void
    {
        $this->export()->assertCreated();
        $this->deleteJson("/api/traders/products/{$this->p34->id}")->assertStatus(422);
        $this->assertTrue($this->traders(fn () => Product::whereKey($this->p34->id)->exists()));

        $unused = $this->traders(fn () => Product::where('code', 'TR-12')->firstOrFail());
        $this->deleteJson("/api/products/{$unused->id}")->assertNotFound();
        $this->deleteJson("/api/traders/products/{$unused->id}")->assertNoContent();
        $this->assertFalse($this->traders(fn () => Product::whereKey($unused->id)->exists()));
    }

    public function test_import_total_uses_only_the_billed_unit_and_estimates_the_other(): void
    {
        $res = $this->import()->assertCreated();

        $res->assertJson([
            'unit' => 'ton', 'ton' => 120, 'ton_estimated' => false,
            'feet' => 3000, 'feet_estimated' => true,         // 120 × 25, an estimate
            'total' => 300000, 'feet_per_ton' => 25,          // 120 × 2,500 — the Feet price is not used
        ]);
    }

    public function test_an_actual_measurement_of_the_other_unit_is_kept_not_overwritten(): void
    {
        $res = $this->import(['unit' => 'feet', 'feet' => 4000, 'ton' => 150, 'other_is_estimate' => false, 'price_per_feet' => 80])->assertCreated();

        $res->assertJson(['feet' => 4000, 'ton' => 150, 'ton_estimated' => false, 'feet_estimated' => false, 'total' => 320000]);
        // Feet billed, so even with an actual TON the total is Feet × Feet price.
    }

    public function test_feet_billed_import_estimates_ton_from_the_factor(): void
    {
        $this->import(['unit' => 'feet', 'feet' => 1000, 'ton' => null, 'price_per_feet' => 80])
            ->assertCreated()->assertJson(['ton' => 40, 'ton_estimated' => true, 'total' => 80000]);
    }

    public function test_changing_the_factor_never_rewrites_existing_records(): void
    {
        $id = $this->import()->json('id');
        $this->putJson('/api/traders/settings', ['feet_per_ton' => 30, 'invoice_prefix' => 'TRD', 'default_unit' => 'ton'])->assertOk();

        // A later edit of the same import keeps the factor it was recorded with.
        $this->putJson("/api/traders/imports/{$id}", ['date' => '2026-12-01', 'boat_name' => 'MV Sonar Tori', 'product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 100, 'price_per_ton' => 2500])
            ->assertOk()->assertJson(['feet' => 2500, 'feet_per_ton' => 25]);
        // New records use the new factor.
        $this->import(['boat_name' => 'New boat'])->assertJson(['feet' => 3600, 'feet_per_ton' => 30]);
    }

    public function test_import_validation(): void
    {
        $this->import(['ton' => 0])->assertStatus(422)->assertJsonValidationErrors('ton');
        $this->import(['price_per_ton' => null])->assertStatus(422)->assertJsonValidationErrors('price_per_ton');
        $this->import(['unit' => 'feet', 'feet' => null])->assertStatus(422)->assertJsonValidationErrors('feet');
        $this->import(['unit' => 'kg'])->assertStatus(422)->assertJsonValidationErrors('unit');
        $this->import(['paid_amount' => 100])->assertStatus(422)->assertJsonValidationErrors('paid_account_id');
        $this->import(['paid_amount' => 999999999, 'paid_account_id' => $this->cash->id])->assertStatus(422);
        $this->import(['ton' => 12.375, 'price_per_ton' => 2500.5])->assertCreated()->assertJson(['total' => 30943.69]);
    }

    public function test_import_paid_now_is_a_traders_cash_out_kept_in_step(): void
    {
        $id = $this->import(['paid_amount' => 100000, 'paid_account_id' => $this->cash->id])->assertCreated()
            ->assertJson(['paid_amount' => 100000, 'paid_account_id' => $this->cash->id])->json('id');

        $tx = $this->traders(fn () => Transaction::where('trader_import_id', $id)->firstOrFail());
        $this->assertSame('out', $tx->direction);
        $this->assertSame('Import Payment', $tx->category_name);

        // Edit: amount and account follow the import.
        $this->putJson("/api/traders/imports/{$id}", ['date' => '2026-12-01', 'boat_name' => 'MV Sonar Tori', 'product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 120, 'price_per_ton' => 2500, 'paid_amount' => 150000, 'paid_account_id' => $this->bank->id])
            ->assertOk()->assertJson(['paid_amount' => 150000, 'paid_account_id' => $this->bank->id]);

        // The linked Cash Out cannot be edited or voided from the ledger.
        $this->putJson("/api/traders/transactions/{$tx->id}", ['date' => '2026-12-01', 'account_id' => $this->cash->id, 'direction' => 'out', 'category_id' => $tx->category_id, 'amount' => 1])->assertStatus(422);
        $this->deleteJson("/api/traders/transactions/{$tx->id}")->assertStatus(422);

        // Paid back to zero → the Cash Out is voided.
        $this->putJson("/api/traders/imports/{$id}", ['date' => '2026-12-01', 'boat_name' => 'MV Sonar Tori', 'product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 120, 'price_per_ton' => 2500, 'paid_amount' => 0])
            ->assertOk()->assertJson(['paid_amount' => 0]);
        $this->assertSame(0, $this->traders(fn () => Transaction::where('trader_import_id', $id)->count()));
    }

    public function test_cancelling_an_import_keeps_it_in_history_and_voids_its_payment(): void
    {
        $id = $this->import(['paid_amount' => 50000, 'paid_account_id' => $this->cash->id])->json('id');

        $this->deleteJson("/api/traders/imports/{$id}", ['reason' => 'Wrong boat'])->assertNoContent();

        $this->assertSoftDeleted('trader_imports', ['id' => $id, 'void_reason' => 'Wrong boat']);
        $this->assertSame(0, $this->traders(fn () => Transaction::where('trader_import_id', $id)->count()));
        $this->assertSame(1, $this->traders(fn () => Transaction::withTrashed()->where('trader_import_id', $id)->count()));
        $this->assertSame([], $this->getJson('/api/traders/imports')->json());
    }

    public function test_import_filters(): void
    {
        $this->import(['date' => '2026-11-01', 'boat_name' => 'Old Boat']);
        $this->import(['date' => '2026-12-01', 'boat_name' => 'MV Sonar Tori']);

        $this->assertSame(['MV Sonar Tori'], collect($this->getJson('/api/traders/imports?from=2026-11-15')->json())->pluck('boat_name')->all());
        $this->assertSame(['Old Boat'], collect($this->getJson('/api/traders/imports?search=old')->json())->pluck('boat_name')->all());
    }

    // ------------------------------------------------------------------ Export

    public function test_export_lines_are_priced_by_their_own_unit(): void
    {
        $res = $this->export()->assertCreated();

        $this->assertSame(54000.0, (float) $res->json('total')); // 10 TON × 3,000 + 200 Feet × 120
        $items = collect($res->json('items'));
        $ton = $items->firstWhere('unit', 'ton');
        $feet = $items->firstWhere('unit', 'feet');
        $this->assertEquals([10, 250, false, true, 30000], [$ton['ton'], $ton['feet'], $ton['ton_estimated'], $ton['feet_estimated'], $ton['line_total']]);
        $this->assertEquals([8, 200, true, false, 24000], [$feet['ton'], $feet['feet'], $feet['ton_estimated'], $feet['feet_estimated'], $feet['line_total']]);
    }

    public function test_export_debits_the_customer_and_paid_now_is_a_traders_cash_in(): void
    {
        $id = $this->export(['paid_amount' => 20000, 'paid_account_id' => $this->cash->id])->assertCreated()
            ->assertJson(['paid_amount' => 20000])->json('id');

        $this->assertEqualsWithDelta(34000, $this->due($this->customer), 0.01);
        $cashIn = $this->traders(fn () => Transaction::where('direction', 'in')->firstOrFail());
        $this->assertEqualsWithDelta(20000, $cashIn->amount, 0.01);
        $this->assertNotNull($cashIn->customer_transaction_id);
        $this->assertSame(2, $this->traders(fn () => CustomerTransaction::where('trader_export_id', $id)->count()));
    }

    public function test_editing_an_export_keeps_the_ledger_in_step(): void
    {
        $id = $this->export(['paid_amount' => 20000, 'paid_account_id' => $this->cash->id])->json('id');

        // New lines and a larger payment into the bank.
        $this->putJson("/api/traders/exports/{$id}", [
            'date' => '2026-12-03', 'customer_id' => $this->customer->id, 'paid_amount' => 30000, 'paid_account_id' => $this->bank->id,
            'items' => [['product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 20, 'rate' => 3000]],
        ])->assertOk()->assertJson(['total' => 60000, 'paid_amount' => 30000, 'paid_account_id' => $this->bank->id]);
        $this->assertEqualsWithDelta(30000, $this->due($this->customer), 0.01);

        // Payment removed → payment and its Cash In voided; full amount due.
        $this->putJson("/api/traders/exports/{$id}", [
            'date' => '2026-12-03', 'customer_id' => $this->customer->id, 'paid_amount' => 0,
            'items' => [['product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 20, 'rate' => 3000]],
        ])->assertOk()->assertJson(['paid_amount' => 0]);
        $this->assertEqualsWithDelta(60000, $this->due($this->customer), 0.01);
        $this->assertSame(0, $this->traders(fn () => Transaction::where('direction', 'in')->count()));
    }

    public function test_moving_an_export_to_another_customer_moves_its_due_and_payment(): void
    {
        $other = $this->traders(fn () => Customer::create(['name' => 'Rahim Traders']));
        $id = $this->export(['paid_amount' => 4000, 'paid_account_id' => $this->cash->id])->json('id');

        $this->putJson("/api/traders/exports/{$id}", [
            'date' => '2026-12-02', 'customer_id' => $other->id, 'paid_amount' => 4000, 'paid_account_id' => $this->cash->id,
            'items' => [['product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 10, 'rate' => 3000]],
        ])->assertOk();

        $this->assertEqualsWithDelta(0, $this->due($this->customer), 0.01);
        $this->assertEqualsWithDelta(26000, $this->due($other), 0.01);
    }

    public function test_cancelling_an_export_voids_its_due_and_payment(): void
    {
        $id = $this->export(['paid_amount' => 20000, 'paid_account_id' => $this->cash->id])->json('id');

        $this->deleteJson("/api/traders/exports/{$id}", ['reason' => 'Order cancelled'])->assertNoContent();

        $this->assertSoftDeleted('trader_exports', ['id' => $id]);
        $this->assertEqualsWithDelta(0, $this->due($this->customer), 0.01);
        $this->assertSame(0, $this->traders(fn () => Transaction::where('direction', 'in')->count()));
    }

    public function test_invoice_numbers_follow_the_prefix_and_are_never_reused(): void
    {
        $first = $this->export()->json('invoice_no');
        $second = $this->export()->json('invoice_no');
        $this->assertSame(['TRD-2026-001', 'TRD-2026-002'], [$first, $second]);

        $this->deleteJson('/api/traders/exports/'.$this->traders(fn () => TraderExport::where('invoice_no', $second)->value('id')))->assertNoContent();
        $this->assertSame('TRD-2026-003', $this->export()->json('invoice_no'));

        $this->putJson('/api/traders/settings', ['feet_per_ton' => 25, 'invoice_prefix' => 'BT', 'default_unit' => 'ton'])->assertOk();
        $this->assertSame('BT-2026-001', $this->export()->json('invoice_no'));
    }

    public function test_export_validation_and_cross_company_references(): void
    {
        $this->export([], [])->assertStatus(422)->assertJsonValidationErrors('items');
        $this->export([], [['product_id' => $this->p34->id, 'unit' => 'ton', 'rate' => 10]])->assertStatus(422)->assertJsonValidationErrors('items.0.ton');
        $this->export(['paid_amount' => 999999], null)->assertStatus(422)->assertJsonValidationErrors('paid_account_id');

        // Industry customers, products and accounts are not Traders'.
        $industryCustomer = Customer::create(['name' => 'Industry buyer']);
        $industryProduct = Product::create(['name' => 'Grey Limestone', 'code' => 'GRL', 'unit' => 'Ton']);
        $industryCash = Account::create(['name' => 'Cash', 'kind' => 'cash', 'system' => true]);
        $this->export(['customer_id' => $industryCustomer->id])->assertStatus(422)->assertJsonValidationErrors('customer_id');
        $this->export([], [['product_id' => $industryProduct->id, 'unit' => 'ton', 'ton' => 1, 'rate' => 1]])->assertStatus(422)->assertJsonValidationErrors('items.0.product_id');
        $this->export(['paid_amount' => 10, 'paid_account_id' => $industryCash->id])->assertStatus(422)->assertJsonValidationErrors('paid_account_id');
    }

    // --------------------------------------------------------------- isolation

    public function test_nothing_reaches_bhuiyan_industry(): void
    {
        $this->import(['paid_amount' => 1000, 'paid_account_id' => $this->cash->id])->assertCreated();
        $this->export(['paid_amount' => 2000, 'paid_account_id' => $this->cash->id])->assertCreated();

        $app = $this->getJson('/api/app-data')->assertOk()->json();
        $this->assertSame([], $app['transactions']);
        $this->assertSame([], $app['customerTransactions']);
        $this->assertSame([], $app['customers']);
        $this->assertSame(0, TraderImport::count());
        $this->assertSame(0, TraderExport::count());

        $boot = $this->getJson('/api/traders/bootstrap')->json();
        $this->assertCount(1, $boot['imports']);
        $this->assertCount(1, $boot['exports']);
        $this->assertCount(2, $boot['transactions']);
    }

    public function test_staff_can_record_but_not_change_or_cancel(): void
    {
        $id = $this->export()->json('id');
        $importId = $this->import()->json('id');

        $staff = User::factory()->create();
        $staff->assignRole('Staff');
        Sanctum::actingAs($staff, [], 'sanctum');

        $this->export()->assertCreated();
        $this->import()->assertCreated();
        $this->deleteJson("/api/traders/exports/{$id}")->assertForbidden();
        $this->deleteJson("/api/traders/imports/{$importId}")->assertForbidden();
        $this->putJson('/api/traders/settings', ['feet_per_ton' => 1, 'invoice_prefix' => 'X', 'default_unit' => 'ton'])->assertForbidden();
    }

    // ------------------------------------------------------------ stock

    private function stockOf(int $productId): array
    {
        return collect($this->getJson('/api/traders/bootstrap')->assertOk()->json('stock.products'))->firstWhere('product_id', $productId);
    }

    public function test_stock_counts_ton_and_feet_separately_by_the_billed_unit_only(): void
    {
        // 120 TON billed (its Feet figure is only an estimate — never counted), plus 500 Feet billed.
        $this->import()->assertCreated();
        $this->import(['unit' => 'feet', 'ton' => null, 'feet' => 500, 'price_per_feet' => 90])->assertCreated();
        // Exports 10 TON of 3/4 and 200 Feet of Dust.
        $this->export()->assertCreated();

        $p34 = $this->stockOf($this->p34->id);
        $this->assertEquals(['imported' => 120, 'exported' => 10, 'available' => 110], $p34['ton']);
        $this->assertEquals(['imported' => 500, 'exported' => 0, 'available' => 500], $p34['feet']);

        $dust = $this->stockOf($this->dust->id);
        $this->assertEquals(['imported' => 0, 'exported' => 200, 'available' => -200], $dust['feet']);
        $this->assertEquals(['imported' => 0, 'exported' => 0, 'available' => 0], $dust['ton']);
    }

    public function test_stock_follows_edits_and_cancellations(): void
    {
        $importId = $this->import()->json('id');
        $exportId = $this->export()->json('id');

        $this->putJson("/api/traders/imports/{$importId}", ['date' => '2026-12-01', 'boat_name' => 'MV Sonar Tori', 'product_id' => $this->dust->id, 'unit' => 'ton', 'ton' => 50, 'price_per_ton' => 2500])->assertOk();
        $this->assertSame(0.0, (float) $this->stockOf($this->p34->id)['ton']['imported']);
        $this->assertSame(50.0, (float) $this->stockOf($this->dust->id)['ton']['imported']);

        $this->deleteJson("/api/traders/exports/{$exportId}", ['reason' => 'Order cancelled'])->assertNoContent();
        $this->assertSame(0.0, (float) $this->stockOf($this->p34->id)['ton']['exported']);

        $this->deleteJson("/api/traders/imports/{$importId}", ['reason' => 'Wrong boat'])->assertNoContent();
        $this->assertSame(0.0, (float) $this->stockOf($this->dust->id)['ton']['imported']);
    }

    public function test_imports_need_a_product_and_old_ones_without_one_are_reported_as_unassigned(): void
    {
        $this->import(['product_id' => null])->assertStatus(422)->assertJsonValidationErrors('product_id');

        $id = $this->import()->json('id');
        $this->traders(fn () => TraderImport::whereKey($id)->update(['product_id' => null]));
        $stock = $this->getJson('/api/traders/bootstrap')->json('stock');
        $this->assertEquals(['ton' => 120, 'feet' => 0, 'count' => 1], $stock['unassigned']);
        $this->assertCount(5, $stock['products']);
    }

    // ------------------------------------------------------------ NV No. / Truck No.

    public function test_import_nv_and_truck_no_are_optional_saved_kept_on_edit_and_searchable(): void
    {
        // Optional: an import saves without them.
        $plain = $this->import()->assertCreated()->assertJsonPath('nv_no', null)->assertJsonPath('truck_no', null)->json('id');

        $id = $this->import(['boat_name' => 'MV Padma', 'nv_no' => ' NV-7781 ', 'truck_no' => 'DHA-1234'])
            ->assertCreated()->assertJsonPath('nv_no', 'NV-7781')->assertJsonPath('truck_no', 'DHA-1234')->json('id');

        // An edit that does not send them keeps them.
        $edit = ['date' => '2026-12-01', 'boat_name' => 'MV Padma', 'product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 90, 'price_per_ton' => 2500];
        $this->putJson("/api/traders/imports/{$id}", $edit)->assertOk()->assertJsonPath('nv_no', 'NV-7781')->assertJsonPath('truck_no', 'DHA-1234');
        // Sending a new value changes it; an empty value clears it on purpose.
        $this->putJson("/api/traders/imports/{$id}", $edit + ['nv_no' => 'NV-9000', 'truck_no' => ''])->assertOk()
            ->assertJsonPath('nv_no', 'NV-9000')->assertJsonPath('truck_no', null);

        $this->assertSame([$id], collect($this->getJson('/api/traders/imports?search=nv-90')->assertOk()->json())->pluck('id')->all());
        $this->assertSame([$id], collect($this->getJson('/api/traders/imports?nv_no=9000')->json())->pluck('id')->all());
        $this->putJson("/api/traders/imports/{$plain}", $edit + ['truck_no' => 'CTG-55'])->assertOk();
        $this->assertSame([$plain], collect($this->getJson('/api/traders/imports?truck_no=ctg')->json())->pluck('id')->all());

        $this->import(['nv_no' => str_repeat('9', 61)])->assertStatus(422)->assertJsonValidationErrors('nv_no');
    }

    public function test_export_nv_and_truck_no_are_optional_saved_kept_on_edit_and_searchable(): void
    {
        $this->export()->assertCreated()->assertJsonPath('nv_no', null)->assertJsonPath('truck_no', null);
        $id = $this->export(['nv_no' => 'NV-4410', 'truck_no' => 'DHA-9876'])->assertCreated()
            ->assertJsonPath('nv_no', 'NV-4410')->assertJsonPath('truck_no', 'DHA-9876')->json('id');

        $edit = ['date' => '2026-12-02', 'customer_id' => $this->customer->id, 'items' => [['product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 5, 'rate' => 3000]]];
        $this->putJson("/api/traders/exports/{$id}", $edit)->assertOk()->assertJsonPath('nv_no', 'NV-4410')->assertJsonPath('truck_no', 'DHA-9876');
        $this->putJson("/api/traders/exports/{$id}", $edit + ['nv_no' => null])->assertOk()->assertJsonPath('nv_no', null)->assertJsonPath('truck_no', 'DHA-9876');

        $this->assertSame([$id], collect($this->getJson('/api/traders/exports?search=dha-98')->assertOk()->json())->pluck('id')->all());
        $this->assertSame([$id], collect($this->getJson('/api/traders/exports?truck_no=9876')->json())->pluck('id')->all());
        // The Traders bootstrap (what the pages load) carries both fields.
        $row = collect($this->getJson('/api/traders/bootstrap')->assertOk()->json('exports'))->firstWhere('id', $id);
        $this->assertNull($row['nv_no']);
        $this->assertSame('DHA-9876', $row['truck_no']);
    }

    // ------------------------------------------------------------ Transport cost

    public function test_export_transport_cost_is_optional_and_accepts_decimals(): void
    {
        // Left out, sent empty or null: the invoice saves with no transport cost.
        $this->export()->assertCreated()->assertJsonPath('transport_cost', null);
        $this->export(['transport_cost' => ''])->assertCreated()->assertJsonPath('transport_cost', null);
        $this->export(['transport_cost' => null])->assertCreated()->assertJsonPath('transport_cost', null);
        $this->export(['transport_cost' => 0])->assertCreated()->assertJsonPath('transport_cost', 0);

        $res = $this->export(['transport_cost' => 2500.75])->assertCreated();
        $this->assertSame(2500.75, (float) $res->json('transport_cost'));
        $this->assertSame(2500.75, $this->traders(fn () => TraderExport::findOrFail($res->json('id'))->transport_cost));

        $this->export(['transport_cost' => -1])->assertUnprocessable()->assertJsonValidationErrors('transport_cost');
        $this->export(['transport_cost' => 'abc'])->assertUnprocessable()->assertJsonValidationErrors('transport_cost');
    }

    public function test_export_transport_cost_is_its_own_customer_debit_never_in_the_total_or_cash_and_bank(): void
    {
        $res = $this->export(['transport_cost' => 3000, 'paid_amount' => 20000, 'paid_account_id' => $this->cash->id])->assertCreated();

        // Product lines only: 10 TON × 3,000 + 200 Feet × 120.
        $this->assertSame(54000.0, (float) $res->json('total'));
        $this->assertEquals([30000, 24000], collect($res->json('items'))->pluck('line_total')->all());
        // The customer owes products + transportation, less what was paid.
        $this->assertEqualsWithDelta(37000, $this->due($this->customer), 0.01);
        // Two separate debits: the invoice's products, and its transportation.
        $this->assertEqualsWithDelta(54000, $this->traders(fn () => (float) CustomerTransaction::where('type', 'sale')->sum('debit')), 0.01);
        $this->assertEqualsWithDelta(3000, $this->traders(fn () => (float) CustomerTransaction::where('type', 'other')->sum('debit')), 0.01);
        // Cash & Bank holds only the payment received — no transport entry.
        $this->assertSame(1, $this->traders(fn () => Transaction::count()));
        $this->assertEqualsWithDelta(20000, $this->traders(fn () => (float) Transaction::sum('amount')), 0.01);

        // "Paid now" may cover the grand total (products + transportation), never more.
        $this->export(['transport_cost' => 3000, 'paid_amount' => 57000.01, 'paid_account_id' => $this->cash->id])->assertUnprocessable();
        $this->export(['transport_cost' => 3000, 'paid_amount' => 57000, 'paid_account_id' => $this->cash->id])->assertCreated();
    }

    public function test_export_transport_cost_is_kept_on_edit_changed_or_cleared(): void
    {
        $id = $this->export(['transport_cost' => 1500])->json('id');
        $edit = ['date' => '2026-12-02', 'customer_id' => $this->customer->id, 'items' => [['product_id' => $this->p34->id, 'unit' => 'ton', 'ton' => 5, 'rate' => 3000]]];

        // Left out of the edit: kept.
        $this->putJson("/api/traders/exports/{$id}", $edit)->assertOk()->assertJsonPath('total', 15000)->assertJsonPath('transport_cost', 1500);
        // Changed: saved, and the total still comes from the lines alone;
        // the customer owes the transportation as well, as its own debit.
        $this->putJson("/api/traders/exports/{$id}", $edit + ['transport_cost' => 1800.5])->assertOk()->assertJsonPath('total', 15000)->assertJsonPath('transport_cost', 1800.5);
        $this->assertEqualsWithDelta(16800.5, $this->due($this->customer), 0.01);
        // Blank: cleared on purpose, and no longer owed.
        $this->putJson("/api/traders/exports/{$id}", $edit + ['transport_cost' => null])->assertOk()->assertJsonPath('transport_cost', null);
        $this->assertEqualsWithDelta(15000, $this->due($this->customer), 0.01);

        // The change is in the audit history.
        $audit = $this->traders(fn () => \App\Models\AuditLog::where('entity_id', $id)->where('action', 'UPDATE')->latest('id')->firstOrFail());
        $this->assertStringContainsString('transport_cost', json_encode($audit->toArray()));

        // The Traders bootstrap (what the pages load) carries it.
        $this->putJson("/api/traders/exports/{$id}", $edit + ['transport_cost' => 900])->assertOk();
        $row = collect($this->getJson('/api/traders/bootstrap')->assertOk()->json('exports'))->firstWhere('id', $id);
        $this->assertEquals(900, $row['transport_cost']);
    }
}
