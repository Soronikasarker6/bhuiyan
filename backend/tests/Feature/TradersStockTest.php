<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\Product;
use App\Models\TraderExport;
use App\Models\TraderImport;
use App\Models\TraderOpeningStock;
use App\Models\TraderRawMaterial;
use App\Models\User;
use App\Support\Company;
use App\Support\CompanyContext;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Role;
use Tests\Concerns\ActsInEachBusiness;
use Tests\TestCase;

/**
 * Bhuiyan Traders stock, against the approved rules (2026-12-20):
 *  - Raw Material Stock = Opening + Raw imports (consumption, raw sales and
 *    wastage not yet recorded); Finished Goods Stock = Opening + Legacy
 *    imports + (production, not yet recorded) − Exports. Kept separate.
 *  - TON and Feet are independent; only actual quantities count (the billed
 *    one, or a typed measurement), never a Feet-per-TON estimate.
 *  - Opening = balance at the start of the count date; movements dated on or
 *    after it are added, earlier ones are not added again.
 *  - Legacy imports are counted as before; unassigned ones are listed apart.
 *  - An export short of stock is refused with the shortages, unless a user
 *    holding TRADERS_STOCK_OVERRIDE overrides it with a reason (audited).
 */
class TradersStockTest extends TestCase
{
    use ActsInEachBusiness, RefreshDatabase;

    private Customer $customer;

    private TraderRawMaterial $raw;

    /** @var array<string, Product> by code */
    private array $p;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);

        [$this->customer, $this->raw, $this->p] = $this->traders(fn () => [
            Customer::create(['name' => 'Karim Builders']),
            TraderRawMaterial::where('code', 'RAW-LS')->firstOrFail(),
            Product::all()->keyBy('code')->all(),
        ]);

        $this->admin = User::factory()->create();
        $this->admin->assignRole('Admin');
        Sanctum::actingAs($this->admin, [], 'sanctum');
    }

    private function traders(callable $fn): mixed
    {
        return app(CompanyContext::class)->run(Company::TRADERS, $fn);
    }

    private function stock(): array
    {
        return $this->getJson('/api/traders/stock')->assertOk()->json();
    }

    private function rawStock(): array
    {
        return collect($this->stock()['raw_materials'])->firstWhere('raw_material_id', $this->raw->id);
    }

    private function finished(string $code): array
    {
        return collect($this->stock()['finished'])->firstWhere('product_id', $this->p[$code]->id);
    }

    private function opening(array $body)
    {
        return $this->putJson('/api/traders/opening-stocks', $body);
    }

    private function import(array $over = [])
    {
        return $this->postJson('/api/traders/imports', array_merge([
            'date' => '2026-12-05', 'boat_name' => 'MV Sonar Tori', 'raw_material_id' => $this->raw->id,
            'unit' => 'feet', 'feet' => 11225, 'ton' => 449, 'other_is_estimate' => false, 'price_per_feet' => 90,
        ], $over));
    }

    /** One Feet line per [code => feet]. */
    private function export(array $feetByCode, array $over = [])
    {
        return $this->postJson('/api/traders/exports', array_merge([
            'date' => '2026-12-10', 'customer_id' => $this->customer->id,
            'items' => collect($feetByCode)->map(fn ($feet, $code) => ['product_id' => $this->p[$code]->id, 'unit' => 'feet', 'feet' => $feet, 'rate' => 100])->values()->all(),
        ], $over));
    }

    private function finishedOpenings(): void
    {
        foreach (['TR-34' => 1000, 'TR-12' => 500, 'TR-14' => 400, 'TR-DUST' => 100] as $code => $feet) {
            $this->opening(['product_id' => $this->p[$code]->id, 'as_of' => '2026-12-01', 'feet' => $feet])->assertOk();
        }
    }

    // ------------------------------------------------------------ the client's demo

    public function test_raw_material_stock_matches_the_client_demo(): void
    {
        // Opening 9,971 Feet / 398.84 TON; input (import) 11,225 Feet / 449.00 TON, both measured.
        $this->opening(['raw_material_id' => $this->raw->id, 'as_of' => '2026-12-01', 'feet' => 9971, 'ton' => 398.84, 'remarks' => 'Yard count'])->assertOk();
        $this->import()->assertCreated();

        $raw = $this->rawStock();
        $this->assertEquals(['opening' => 9971, 'imported' => 11225, 'production_consumption' => null, 'raw_sales' => null, 'wastage' => null, 'current' => 21196], $raw['feet']);
        $this->assertEquals(['opening' => 398.84, 'imported' => 449, 'production_consumption' => null, 'raw_sales' => null, 'wastage' => null, 'current' => 847.84], $raw['ton']);
        $this->assertEquals(['ton' => 0, 'feet' => 0], $raw['incomplete']);
        $this->assertSame(1, $raw['imports']);
        $this->assertSame(['production_consumption', 'raw_sales', 'wastage'], $this->stock()['not_recorded']['raw']);

        // The import went to raw stock only: no finished product moved.
        foreach ($this->stock()['finished'] as $product) {
            $this->assertEquals(0, $product['ton']['current']);
            $this->assertEquals(0, $product['feet']['current']);
        }
    }

    public function test_exports_of_the_demo_take_1254_feet_of_finished_goods_and_leave_raw_unchanged(): void
    {
        $this->opening(['raw_material_id' => $this->raw->id, 'as_of' => '2026-12-01', 'feet' => 9971, 'ton' => 398.84])->assertOk();
        $this->import()->assertCreated();
        $this->finishedOpenings();

        $this->export(['TR-34' => 734, 'TR-12' => 300, 'TR-14' => 150, 'TR-DUST' => 70])->assertCreated();

        $expect = ['TR-34' => [1000, 734, 266], 'TR-12' => [500, 300, 200], 'TR-14' => [400, 150, 250], 'TR-DUST' => [100, 70, 30]];
        $exported = 0;
        foreach ($expect as $code => [$opening, $out, $current]) {
            $feet = $this->finished($code)['feet'];
            $this->assertEquals(['opening' => $opening, 'legacy_imported' => 0, 'produced' => null, 'exported' => $out, 'current' => $current], $feet, $code);
            // Billed in Feet with the TON left as an estimate: no TON is taken.
            $this->assertEquals(0, $this->finished($code)['ton']['exported']);
            $exported += $feet['exported'];
        }
        $this->assertEquals(1254, $exported);
        $this->assertEquals(0, $this->finished('TR-16MM')['feet']['exported']);

        $raw = $this->rawStock();
        $this->assertEquals(21196, $raw['feet']['current']);
        $this->assertEquals(847.84, $raw['ton']['current']);
    }

    // ------------------------------------------------------------ units

    public function test_estimated_values_are_never_counted_and_incomplete_totals_say_so(): void
    {
        $this->opening(['raw_material_id' => $this->raw->id, 'as_of' => '2026-12-01', 'feet' => 9971, 'ton' => 398.84])->assertOk();
        // Billed in Feet, TON left to the 25 Feet/TON estimate (449): not counted.
        $this->import(['ton' => null, 'other_is_estimate' => true])->assertCreated()->assertJson(['ton' => 449, 'ton_estimated' => true]);

        $raw = $this->rawStock();
        $this->assertEquals(21196, $raw['feet']['current']);
        $this->assertEquals(0, $raw['ton']['imported']);
        $this->assertEquals(398.84, $raw['ton']['current']);
        $this->assertEquals(['ton' => 1, 'feet' => 0], $raw['incomplete']);
    }

    public function test_a_typed_measurement_of_the_other_unit_counts_on_export_lines(): void
    {
        $this->opening(['product_id' => $this->p['TR-34']->id, 'as_of' => '2026-12-01', 'feet' => 1000, 'ton' => 40])->assertOk();
        $this->postJson('/api/traders/exports', [
            'date' => '2026-12-10', 'customer_id' => $this->customer->id,
            'items' => [
                ['product_id' => $this->p['TR-34']->id, 'unit' => 'feet', 'feet' => 100, 'ton' => 4, 'other_is_estimate' => false, 'rate' => 100],
                ['product_id' => $this->p['TR-34']->id, 'unit' => 'feet', 'feet' => 50, 'rate' => 100],
            ],
        ])->assertCreated();

        $p = $this->finished('TR-34');
        $this->assertEquals(150, $p['feet']['exported']);
        $this->assertEquals(4, $p['ton']['exported']);   // the second line's estimated 2 TON is not taken
        $this->assertEquals(36, $p['ton']['current']);
        $this->assertEquals(['ton' => 1, 'feet' => 0], $p['incomplete']);
    }

    // ------------------------------------------------------------ count date

    public function test_movements_before_the_count_date_are_not_added_again(): void
    {
        $this->import(['date' => '2026-11-20', 'boat_name' => 'Before the count'])->assertCreated();
        $this->opening(['raw_material_id' => $this->raw->id, 'as_of' => '2026-12-01', 'feet' => 9971])->assertOk();
        $this->import(['date' => '2026-12-01', 'boat_name' => 'On the count date'])->assertCreated();

        $raw = $this->rawStock();
        $this->assertEquals(9971 + 11225, $raw['feet']['current']);
        $this->assertSame(1, $raw['before_opening']);
        $this->assertNull($raw['ton']['opening']); // TON not counted: blank, never derived from Feet
        $this->assertEquals(449, $raw['ton']['current']);

        // An export dated before the product's count date is already in its count: not taken, not checked.
        $this->opening(['product_id' => $this->p['TR-34']->id, 'as_of' => '2026-12-05', 'feet' => 100])->assertOk();
        $this->export(['TR-34' => 500], ['date' => '2026-12-04'])->assertCreated();
        $p = $this->finished('TR-34');
        $this->assertEquals(100, $p['feet']['current']);
        $this->assertSame(1, $p['before_opening']['export_lines']);
    }

    // ------------------------------------------------------------ legacy imports

    public function test_legacy_imports_stay_counted_as_today_and_unassigned_ones_are_listed_apart(): void
    {
        [$legacy, $unassigned] = $this->traders(fn () => [
            TraderImport::create(['reference_no' => 'IMP-2026-901', 'date' => '2026-12-02', 'boat_name' => 'Old', 'product_id' => $this->p['TR-14']->id,
                'unit' => 'ton', 'ton' => 8, 'feet' => 200, 'ton_estimated' => false, 'feet_estimated' => true, 'total' => 1, 'feet_per_ton' => 25]),
            TraderImport::create(['reference_no' => 'IMP-2026-902', 'date' => '2026-12-02', 'boat_name' => 'Older', 'product_id' => null,
                'unit' => 'ton', 'ton' => 3, 'feet' => 75, 'ton_estimated' => false, 'feet_estimated' => true, 'total' => 1, 'feet_per_ton' => 25]),
        ]);

        $p = $this->finished('TR-14');
        $this->assertEquals(['opening' => null, 'legacy_imported' => 8, 'produced' => null, 'exported' => 0, 'current' => 8], $p['ton']);
        $this->assertEquals(0, $p['feet']['current']);  // billed unit only, as before
        $this->assertSame(1, $p['legacy_imports']);
        $this->assertEquals(['ton' => 3, 'feet' => 0, 'count' => 1, 'references' => ['IMP-2026-902']], $this->stock()['unassigned']);
        $this->assertEquals(0, $this->rawStock()['ton']['current']);  // not moved to raw

        // Editing a legacy import keeps its product; it cannot be reclassified here.
        $edit = ['date' => '2026-12-02', 'boat_name' => 'Old (corrected)', 'unit' => 'ton', 'ton' => 6, 'price_per_ton' => 100];
        $this->putJson("/api/traders/imports/{$legacy->id}", $edit + ['raw_material_id' => $this->raw->id])->assertStatus(422)->assertJsonValidationErrors('raw_material_id');
        $this->putJson("/api/traders/imports/{$legacy->id}", $edit + ['product_id' => $this->p['TR-34']->id])->assertStatus(422)->assertJsonValidationErrors('product_id');
        $this->putJson("/api/traders/imports/{$legacy->id}", $edit)->assertOk()->assertJson(['product_id' => $this->p['TR-14']->id, 'raw_material_id' => null]);
        $this->putJson("/api/traders/imports/{$unassigned->id}", $edit)->assertOk()->assertJson(['product_id' => null, 'raw_material_id' => null]);
        $this->assertEquals(6, $this->finished('TR-14')['ton']['current']);
    }

    public function test_new_imports_bring_in_raw_material_never_a_finished_product(): void
    {
        $this->import(['raw_material_id' => null])->assertStatus(422)->assertJsonValidationErrors('raw_material_id');
        $this->import(['product_id' => $this->p['TR-34']->id])->assertStatus(422)->assertJsonValidationErrors('product_id');

        $id = $this->import()->assertCreated()->assertJson(['raw_material_id' => $this->raw->id, 'product_id' => null])->json('id');
        $this->assertEquals(11225, $this->rawStock()['feet']['current']);

        // Cancelling the import takes it back out of raw stock.
        $this->deleteJson("/api/traders/imports/{$id}", ['reason' => 'Wrong boat'])->assertNoContent();
        $this->assertEquals(0, $this->rawStock()['feet']['current']);
    }

    // ------------------------------------------------------------ shortage

    public function test_a_shortage_is_refused_with_the_details_and_nothing_is_saved(): void
    {
        $this->finishedOpenings();

        $res = $this->export(['TR-34' => 1200, 'TR-DUST' => 70])->assertStatus(422)
            ->assertJson(['code' => 'stock_shortage', 'can_override' => true]);
        $this->assertEquals([[
            'product_id' => $this->p['TR-34']->id, 'product' => '3/4 Size Limestone', 'unit' => 'feet',
            'available' => 1000, 'requested' => 1200, 'deficit' => 200,
        ]], $res->json('shortages'));

        $this->assertSame(0, $this->traders(fn () => TraderExport::withTrashed()->count()));
        $this->assertSame(0, $this->traders(fn () => CustomerTransaction::count()));
        $this->assertEquals(1000, $this->finished('TR-34')['feet']['current']);
    }

    public function test_override_needs_the_permission(): void
    {
        $this->finishedOpenings();
        $manager = User::factory()->create();
        $manager->assignRole('Manager');
        Sanctum::actingAs($manager, [], 'sanctum');

        $this->export(['TR-34' => 1200])->assertStatus(422)->assertJson(['can_override' => false]);
        $this->export(['TR-34' => 1200], ['stock_override' => true, 'stock_override_reason' => 'Customer waiting'])->assertForbidden();
        $this->assertSame(0, $this->traders(fn () => TraderExport::withTrashed()->count()));

        // Granted through the role (Traders Settings → Roles): allowed.
        Role::findByName('Manager', 'api')->givePermissionTo('TRADERS_STOCK_OVERRIDE');
        $this->export(['TR-34' => 1200], ['stock_override' => true, 'stock_override_reason' => 'Customer waiting'])->assertCreated();
    }

    public function test_override_needs_a_reason(): void
    {
        $this->finishedOpenings();
        $this->export(['TR-34' => 1200], ['stock_override' => true])->assertStatus(422)->assertJsonValidationErrors('stock_override_reason');
        $this->export(['TR-34' => 1200], ['stock_override' => true, 'stock_override_reason' => '   '])->assertStatus(422)->assertJsonValidationErrors('stock_override_reason');
        $this->assertSame(0, $this->traders(fn () => TraderExport::withTrashed()->count()));
    }

    public function test_an_authorized_override_is_saved_with_reason_snapshot_and_audit(): void
    {
        $this->finishedOpenings();

        $export = $this->export(['TR-34' => 1200], ['stock_override' => true, 'stock_override_reason' => 'Boat arriving tomorrow'])
            ->assertCreated()
            ->assertJson(['stock_override_reason' => 'Boat arriving tomorrow'])
            ->json();
        $this->assertNotNull($export['stock_override_at']);
        $this->assertNotNull($export['stock_override_by_user_id']);
        $this->assertEquals([['product_id' => $this->p['TR-34']->id, 'product' => '3/4 Size Limestone', 'unit' => 'feet', 'available' => 1000, 'requested' => 1200, 'deficit' => 200]], $export['stock_shortage']);

        // Negative stock is allowed after an override, and shown as such.
        $this->assertEquals(-200, $this->finished('TR-34')['feet']['current']);

        $audit = DB::table('audit_logs')->where('action', 'STOCK_OVERRIDE')->first();
        $this->assertNotNull($audit);
        $this->assertSame('TraderExport', $audit->entity_type);
        $this->assertSame((string) $export['id'], $audit->entity_id);
        $this->assertSame('Boat arriving tomorrow', $audit->reason);
        $this->assertSame('traders', $audit->company);
        // Who overrode, from the server-side identity (the user's Traders account).
        $this->assertSame($export['stock_override_by_user_id'], (int) $audit->performed_by_user_id);
        $this->assertStringContainsString('3/4 Size Limestone short 200 Feet', $audit->summary);

        // An override flag with enough stock records nothing.
        $plain = $this->export(['TR-12' => 10], ['stock_override' => true, 'stock_override_reason' => 'not needed'])->assertCreated()->json();
        $this->assertNull($plain['stock_override_reason']);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'STOCK_OVERRIDE')->count());
    }

    public function test_editing_and_cancelling_an_export_give_its_stock_back(): void
    {
        $this->finishedOpenings();
        $id = $this->export(['TR-34' => 700])->assertCreated()->json('id');
        $edit = fn (int $feet, array $over = []) => $this->putJson("/api/traders/exports/{$id}", array_merge([
            'date' => '2026-12-10', 'customer_id' => $this->customer->id,
            'items' => [['product_id' => $this->p['TR-34']->id, 'unit' => 'feet', 'feet' => $feet, 'rate' => 100]],
        ], $over));

        // Its own 700 count as available while it is corrected: 900 of 1,000 is fine.
        $edit(900)->assertOk();
        $this->assertEquals(100, $this->finished('TR-34')['feet']['current']);
        // 1,100 is 100 short.
        $edit(1100)->assertStatus(422)->assertJsonPath('shortages.0.deficit', 100)->assertJsonPath('shortages.0.available', 1000);
        $this->assertEquals(100, $this->finished('TR-34')['feet']['current']);

        // Moving it to another product gives the first one's stock back.
        $this->putJson("/api/traders/exports/{$id}", [
            'date' => '2026-12-10', 'customer_id' => $this->customer->id,
            'items' => [['product_id' => $this->p['TR-12']->id, 'unit' => 'feet', 'feet' => 100, 'rate' => 100]],
        ])->assertOk();
        $this->assertEquals(1000, $this->finished('TR-34')['feet']['current']);
        $this->assertEquals(400, $this->finished('TR-12')['feet']['current']);

        $this->deleteJson("/api/traders/exports/{$id}", ['reason' => 'Order cancelled'])->assertNoContent();
        $this->assertEquals(500, $this->finished('TR-12')['feet']['current']);
    }

    public function test_correcting_an_overridden_invoice_without_taking_more_does_not_ask_again(): void
    {
        $this->finishedOpenings();
        $id = $this->export(['TR-34' => 1200], ['stock_override' => true, 'stock_override_reason' => 'Urgent'])->assertCreated()->json('id');

        $this->putJson("/api/traders/exports/{$id}", [
            'date' => '2026-12-10', 'customer_id' => $this->customer->id, 'notes' => 'Corrected price',
            'items' => [['product_id' => $this->p['TR-34']->id, 'unit' => 'feet', 'feet' => 1200, 'rate' => 120]],
        ])->assertOk()->assertJson(['total' => 144000, 'stock_override_reason' => 'Urgent']);

        // Taking more than before while still short asks again.
        $this->putJson("/api/traders/exports/{$id}", [
            'date' => '2026-12-10', 'customer_id' => $this->customer->id,
            'items' => [['product_id' => $this->p['TR-34']->id, 'unit' => 'feet', 'feet' => 1300, 'rate' => 120]],
        ])->assertStatus(422)->assertJsonPath('code', 'stock_shortage');
    }

    public function test_competing_exports_are_checked_one_after_the_other(): void
    {
        $this->finishedOpenings();
        $this->export(['TR-34' => 600])->assertCreated();
        // The second sees what the first took: only 400 left.
        $this->export(['TR-34' => 600])->assertStatus(422)->assertJsonPath('shortages.0.available', 400);
        $this->export(['TR-34' => 400])->assertCreated();
        $this->assertEquals(0, $this->finished('TR-34')['feet']['current']);
    }

    // ------------------------------------------------------------ opening stock

    public function test_opening_stock_is_saved_corrected_in_place_and_audited(): void
    {
        $body = ['product_id' => $this->p['TR-34']->id, 'as_of' => '2026-12-01', 'ton' => 40, 'remarks' => 'First count'];
        $this->opening($body)->assertOk()->assertJson(['opening' => ['ton' => 40, 'feet' => null, 'remarks' => 'First count']]);
        $this->opening(['feet' => 1000] + $body)->assertOk()->assertJson(['opening' => ['ton' => 40, 'feet' => 1000]]);

        $this->assertSame(1, $this->traders(fn () => TraderOpeningStock::count()));
        $this->assertSame(['CREATE', 'UPDATE'], DB::table('audit_logs')->where('entity_type', 'TraderOpeningStock')->orderBy('id')->pluck('action')->all());
        $p = $this->finished('TR-34');
        $this->assertEquals(['as_of' => '2026-12-01', 'ton' => 40, 'feet' => 1000], array_intersect_key($p['opening'], array_flip(['as_of', 'ton', 'feet'])));

        // Removing it is audited too, and every movement counts again.
        $this->deleteJson("/api/traders/opening-stocks/{$p['opening']['id']}", ['reason' => 'Wrong count'])->assertNoContent();
        $this->assertNull($this->finished('TR-34')['opening']);
        $this->assertSame(1, DB::table('audit_logs')->where('entity_type', 'TraderOpeningStock')->where('action', 'VOID')->count());
        $this->assertSame(1, DB::table('trader_opening_stocks')->count());   // still stored
    }

    public function test_an_opening_absorbs_every_earlier_record_including_legacy_ones_which_stay_stored(): void
    {
        // Legacy import into 1/4 and two exports, all before the physical count on 10 Dec.
        $this->traders(fn () => TraderImport::create(['reference_no' => 'IMP-2026-901', 'date' => '2026-12-02', 'boat_name' => 'Old', 'product_id' => $this->p['TR-14']->id,
            'unit' => 'feet', 'feet' => 900, 'ton_estimated' => true, 'feet_estimated' => false, 'total' => 1, 'feet_per_ton' => 25]));
        $this->opening(['product_id' => $this->p['TR-14']->id, 'as_of' => '2026-12-01', 'feet' => 0])->assertOk();
        $this->export(['TR-14' => 300], ['date' => '2026-12-05'])->assertCreated();
        $this->export(['TR-14' => 100], ['date' => '2026-12-09'])->assertCreated();
        $this->assertEquals(500, $this->finished('TR-14')['feet']['current']);

        // Physical count on 10 Dec found 450 Feet: everything earlier is inside that figure.
        $this->opening(['product_id' => $this->p['TR-14']->id, 'as_of' => '2026-12-10', 'feet' => 450])->assertOk();
        $this->export(['TR-14' => 50], ['date' => '2026-12-10'])->assertCreated();   // on the count date: counts

        $p = $this->finished('TR-14');
        $this->assertEquals(['opening' => 450, 'legacy_imported' => 0, 'produced' => null, 'exported' => 50, 'current' => 400], $p['feet']);
        $this->assertEquals(['legacy_imports' => 1, 'export_lines' => 2], $p['before_opening']);

        // History is untouched: every record is still stored and listed.
        $this->assertSame(1, $this->traders(fn () => TraderImport::where('product_id', $this->p['TR-14']->id)->count()));
        $this->assertCount(3, $this->getJson('/api/traders/exports')->assertOk()->json());
    }

    public function test_removal_shows_a_preview_needs_a_reason_and_is_fully_audited(): void
    {
        $this->opening(['product_id' => $this->p['TR-14']->id, 'as_of' => '2026-12-01', 'feet' => 1000])->assertOk();
        $this->export(['TR-14' => 300], ['date' => '2026-12-05'])->assertCreated();
        $this->opening(['product_id' => $this->p['TR-14']->id, 'as_of' => '2026-12-10', 'feet' => 650, 'remarks' => 'Count 10 Dec'])->assertOk();
        $this->export(['TR-14' => 50], ['date' => '2026-12-12'])->assertCreated();
        $id = $this->finished('TR-14')['opening']['id'];

        // Preview only: nothing changes.
        $this->getJson("/api/traders/opening-stocks/{$id}/removal-preview")->assertOk()->assertExactJson([
            'item' => '1/4 Size Limestone',
            'type' => 'finished_product',
            'opening' => $this->finished('TR-14')['opening'],
            'current' => ['ton' => 0, 'feet' => 600],
            'after_removal' => ['ton' => 0, 'feet' => -350],   // no opening: 0 − 300 − 50
            'reactivated_records' => 1,
        ]);
        $this->assertNotNull($this->finished('TR-14')['opening']);

        // Never accidental: a reason is required.
        $this->deleteJson("/api/traders/opening-stocks/{$id}")->assertStatus(422)->assertJsonValidationErrors('reason');
        $this->deleteJson("/api/traders/opening-stocks/{$id}", ['reason' => '  '])->assertStatus(422);
        $this->assertNotNull($this->finished('TR-14')['opening']);

        // Permission-controlled.
        $staff = User::factory()->create();
        $staff->assignRole('Staff');
        Sanctum::actingAs($staff, [], 'sanctum');
        $this->getJson("/api/traders/opening-stocks/{$id}/removal-preview")->assertForbidden();
        $this->deleteJson("/api/traders/opening-stocks/{$id}", ['reason' => 'x'])->assertForbidden();
        Sanctum::actingAs($this->admin, [], 'sanctum');

        $this->deleteJson("/api/traders/opening-stocks/{$id}", ['reason' => 'Count date was wrong'])->assertNoContent();
        $this->assertNull($this->finished('TR-14')['opening']);
        $this->assertEquals(-350, $this->finished('TR-14')['feet']['current']);

        // Kept, not erased: soft-deleted with who removed it and why.
        $row = DB::table('trader_opening_stocks')->where('id', $id)->first();
        $this->assertNotNull($row);
        $this->assertNotNull($row->deleted_at);
        $this->assertSame('Count date was wrong', $row->removal_reason);
        $this->assertNotNull($row->removed_by_user_id);
        $this->assertEquals(650, $row->feet);

        // A new count can be entered afterwards; the removed one stays as history.
        $this->opening(['product_id' => $this->p['TR-14']->id, 'as_of' => '2026-12-11', 'feet' => 600])->assertOk();
        $this->assertSame(2, DB::table('trader_opening_stocks')->where('product_id', $this->p['TR-14']->id)->count());
        $this->assertEquals(550, $this->finished('TR-14')['feet']['current']);   // 600 − the 50 exported on 12 Dec

        $audit = DB::table('audit_logs')->where('entity_type', 'TraderOpeningStock')->where('action', 'VOID')->first();
        $before = json_decode($audit->before_data, true);
        $this->assertSame('Count date was wrong', $audit->reason);
        $this->assertNotNull($audit->performed_by_user_id);
        $this->assertNotNull($audit->performed_at);
        $this->assertSame(['1/4 Size Limestone', '2026-12-10', null, 650.0, 'Count 10 Dec'], [$before['item'], $before['as_of'], $before['ton'], (float) $before['feet'], $before['remarks']]);
        $this->assertNotNull($before['entered_by_user_id']);
        $this->assertNotNull($before['entered_at']);
        $this->assertEquals(['stock_before_removal' => ['ton' => 0, 'feet' => 600], 'stock_after_removal' => ['ton' => 0, 'feet' => -350], 'reactivated_records' => 1], json_decode($audit->metadata, true));
        $this->assertStringContainsString('count date 2026-12-10: 650 Feet', $audit->summary);
    }

    public function test_opening_stock_validation_and_permission(): void
    {
        $id = $this->p['TR-34']->id;
        $this->opening(['product_id' => $id, 'as_of' => '2026-12-01'])->assertStatus(422)->assertJsonValidationErrors(['ton', 'feet']);
        $this->opening(['product_id' => $id, 'as_of' => '2026-12-01', 'feet' => -1])->assertStatus(422)->assertJsonValidationErrors('feet');
        $this->opening(['as_of' => '2026-12-01', 'feet' => 1])->assertStatus(422);
        $this->opening(['product_id' => $id, 'raw_material_id' => $this->raw->id, 'as_of' => '2026-12-01', 'feet' => 1])->assertStatus(422);
        $this->opening(['product_id' => $id, 'as_of' => now()->addDay()->toDateString(), 'feet' => 1])->assertStatus(422)->assertJsonValidationErrors('as_of');

        $staff = User::factory()->create();
        $staff->assignRole('Staff');
        Sanctum::actingAs($staff, [], 'sanctum');
        $this->opening(['product_id' => $id, 'as_of' => '2026-12-01', 'feet' => 1])->assertForbidden();
    }

    // ------------------------------------------------------------ no data loss

    public function test_a_product_with_opening_stock_cannot_be_deleted_even_after_removal(): void
    {
        $this->opening(['product_id' => $this->p['TR-16MM']->id, 'as_of' => '2026-12-01', 'feet' => 10])->assertOk();
        $this->deleteJson("/api/traders/products/{$this->p['TR-16MM']->id}")->assertStatus(422);

        $id = $this->finished('TR-16MM')['opening']['id'];
        $this->deleteJson("/api/traders/opening-stocks/{$id}", ['reason' => 'Wrong'])->assertNoContent();
        // The removed opening is still stored and still refers to the product.
        $this->deleteJson("/api/traders/products/{$this->p['TR-16MM']->id}")->assertStatus(422);
        $this->assertTrue($this->traders(fn () => Product::whereKey($this->p['TR-16MM']->id)->exists()));
    }

    public function test_rolling_back_the_stock_migrations_refuses_while_data_exists(): void
    {
        $this->opening(['product_id' => $this->p['TR-34']->id, 'as_of' => '2026-12-01', 'feet' => 10])->assertOk();
        $id = $this->finished('TR-34')['opening']['id'];
        $this->deleteJson("/api/traders/opening-stocks/{$id}", ['reason' => 'Wrong'])->assertNoContent();
        $this->import()->assertCreated();

        foreach (['2026_12_20_000003_keep_removed_trader_opening_stocks', '2026_12_20_000002_traders_raw_and_opening_stock'] as $name) {
            $migration = require database_path("migrations/{$name}.php");
            try {
                $migration->down();
                $this->fail("{$name} rolled back over existing data");
            } catch (\RuntimeException $e) {
                $this->assertStringContainsString('Not rolled back', $e->getMessage());
            }
        }
        $this->assertSame(1, DB::table('trader_opening_stocks')->count());
        $this->assertSame(1, DB::table('trader_imports')->whereNotNull('raw_material_id')->count());
    }

    // ------------------------------------------------------------ isolation & review

    public function test_industry_is_unaffected(): void
    {
        $industryProduct = Product::create(['name' => 'Industry Stone', 'code' => 'IND-1', 'unit' => 'Ton']);
        $this->finishedOpenings();
        $this->import()->assertCreated();
        $this->export(['TR-34' => 100])->assertCreated();

        // Traders stock lists Traders products only; an Industry product is not a Traders one.
        $this->assertNotContains($industryProduct->id, collect($this->stock()['finished'])->pluck('product_id')->all());
        $this->opening(['product_id' => $industryProduct->id, 'as_of' => '2026-12-01', 'feet' => 1])->assertStatus(422)->assertJsonValidationErrors('product_id');

        $app = $this->getJson('/api/app-data')->assertOk()->json();
        $this->assertSame([], $app['customerTransactions']);
        $this->assertSame(0, TraderOpeningStock::count());   // the Industry context sees none of it
        $this->assertSame(0, TraderRawMaterial::count());
    }

    public function test_stock_review_command_is_read_only(): void
    {
        $this->import()->assertCreated();
        $before = [DB::table('trader_imports')->get()->toArray(), DB::table('trader_exports')->get()->toArray(), DB::table('trader_opening_stocks')->count()];

        $this->artisan('traders:stock-review')->assertSuccessful()->expectsOutputToContain('Read-only: nothing was changed.');

        $this->assertEquals($before, [DB::table('trader_imports')->get()->toArray(), DB::table('trader_exports')->get()->toArray(), DB::table('trader_opening_stocks')->count()]);
    }
}
