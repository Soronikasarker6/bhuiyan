<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\AuditLog;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\MeshSize;
use App\Models\Product;
use App\Models\ProductionEntry;
use App\Models\Sale;
use App\Models\Transaction;
use App\Models\User;
use App\Services\CustomerLedgerService;
use App\Services\InventoryService;
use App\Services\ProfitService;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Bhuiyan Industry: the optional transport cost on a sale (finished product
 * and raw material). It is recorded with the sale and shown beside it, but
 * never added to a line, the invoice total, the customer's due, Cash & Bank
 * or Profit & Loss — a transport payment is entered in Cash & Bank as its own
 * Cash Out, which P&L already counts.
 */
class SaleTransportCostTest extends TestCase
{
    use RefreshDatabase;

    private Product $product;

    private Product $limestone;

    private MeshSize $mesh;

    private Customer $customer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);

        Account::create(['name' => 'Cash', 'kind' => 'cash', 'system' => true]);
        $this->product = Product::factory()->create();
        $this->limestone = Product::factory()->create(['name' => 'Vietnam White Limestone']);
        $this->mesh = MeshSize::factory()->create(['bag_kg' => 50]);
        $this->customer = Customer::factory()->create();
        ProductionEntry::create(['date' => '2026-01-01', 'product_id' => $this->product->id, 'mesh_id' => $this->mesh->id, 'bags' => 3000]);
        app(InventoryService::class)->receiveStock([
            'date' => '2026-01-01', 'product_id' => $this->limestone->id, 'gross_weight_kg' => 100_000, 'tare_weight_kg' => 0,
        ]);

        $user = User::factory()->create();
        $user->assignRole('Admin');
        Sanctum::actingAs($user, ['*']);
    }

    /** 100 bags × 50 kg = 5 Ton × 2,000 = 10,000. */
    private function finished(array $over = []): array
    {
        return array_merge([
            'date' => '2026-02-01', 'customer_id' => $this->customer->id,
            'items' => [['product_id' => $this->product->id, 'mesh_size_id' => $this->mesh->id, 'bags' => 100, 'rate_per_ton' => 2000]],
        ], $over);
    }

    /** 20,000 kg = 20 Ton × 3,000 = 60,000. */
    private function raw(array $over = []): array
    {
        return array_merge([
            'sale_type' => 'raw_material', 'date' => '2026-02-01', 'customer_id' => $this->customer->id,
            'product_id' => $this->limestone->id, 'net_weight_kg' => 20_000, 'rate_per_ton' => 3_000,
        ], $over);
    }

    private function balance(): float
    {
        return app(CustomerLedgerService::class)->totals($this->customer->id)['balance'];
    }

    public function test_transport_cost_is_optional_and_accepts_decimals(): void
    {
        $this->postJson('/api/sales', $this->finished())->assertCreated()->assertJsonPath('transport_cost', null);
        $this->postJson('/api/sales', $this->finished(['transport_cost' => '']))->assertCreated()->assertJsonPath('transport_cost', null);
        $this->postJson('/api/sales', $this->finished(['transport_cost' => null]))->assertCreated()->assertJsonPath('transport_cost', null);

        $id = $this->postJson('/api/sales', $this->finished(['transport_cost' => 1250.75]))->assertCreated()
            ->assertJsonPath('transport_cost', 1250.75)->json('id');
        $this->assertSame(1250.75, Sale::findOrFail($id)->transport_cost);

        $this->postJson('/api/sales', $this->finished(['transport_cost' => -1]))->assertUnprocessable()->assertJsonValidationErrors('transport_cost');
        $this->postJson('/api/sales', $this->finished(['transport_cost' => 'abc']))->assertUnprocessable()->assertJsonValidationErrors('transport_cost');
    }

    public function test_finished_sale_transport_cost_is_never_added_to_the_total_due_or_cash_and_bank(): void
    {
        $this->postJson('/api/sales', $this->finished(['transport_cost' => 1500, 'paid_at_sale' => 4000]))->assertCreated()
            ->assertJsonPath('total_amount', 10000)
            ->assertJsonPath('items.0.amount', 10000)
            ->assertJsonPath('amount_paid', 4000)
            ->assertJsonPath('amount_due', 6000)
            ->assertJsonPath('transport_cost', 1500);

        $this->assertEqualsWithDelta(6000, $this->balance(), 0.001);
        $this->assertEqualsWithDelta(10000, (float) CustomerTransaction::where('type', 'sale')->sum('debit'), 0.001);
        // Cash & Bank holds only the money received at sale.
        $this->assertSame(1, Transaction::count());
        $this->assertEqualsWithDelta(4000, (float) Transaction::sole()->amount, 0.001);
        // "Paid at sale" is still capped by the invoice total, not total + transport.
        $this->postJson('/api/sales', $this->finished(['transport_cost' => 1500, 'paid_at_sale' => 11000]))->assertUnprocessable();
    }

    public function test_raw_material_sale_transport_cost_is_saved_and_kept_out_of_the_total(): void
    {
        $id = $this->postJson('/api/sales', $this->raw(['transport_cost' => 2200.5]))->assertCreated()
            ->assertJsonPath('total_amount', 60000)
            ->assertJsonPath('transport_cost', 2200.5)->json('id');

        $this->assertEqualsWithDelta(60000, $this->balance(), 0.001);
        $this->assertSame(0, Transaction::count());

        $this->putJson("/api/sales/{$id}", $this->raw(['net_weight_kg' => 10_000, 'transport_cost' => 900]))->assertOk()
            ->assertJsonPath('total_amount', 30000)->assertJsonPath('transport_cost', 900);
        $this->assertEqualsWithDelta(30000, $this->balance(), 0.001);
    }

    public function test_transport_cost_is_kept_on_edit_changed_or_cleared_and_audited(): void
    {
        $id = $this->postJson('/api/sales', $this->finished(['transport_cost' => 1500]))->json('id');

        // Left out of the edit: kept.
        $this->putJson("/api/sales/{$id}", $this->finished(['truck_no' => 'DHA-1']))->assertOk()->assertJsonPath('transport_cost', 1500);
        // Changed: saved, and the total still comes from the lines alone.
        $this->putJson("/api/sales/{$id}", $this->finished(['transport_cost' => 1800.25]))->assertOk()
            ->assertJsonPath('transport_cost', 1800.25)->assertJsonPath('total_amount', 10000);
        $this->assertEqualsWithDelta(10000, $this->balance(), 0.001);
        // Blank: cleared on purpose.
        $this->putJson("/api/sales/{$id}", $this->finished(['transport_cost' => null]))->assertOk()->assertJsonPath('transport_cost', null);

        $audit = AuditLog::where('entity_id', $id)->where('action', 'UPDATE')->latest('id')->firstOrFail();
        $this->assertStringContainsString('transport_cost', json_encode($audit->toArray()));

        // The app data the pages load carries it.
        $this->putJson("/api/sales/{$id}", $this->finished(['transport_cost' => 700]))->assertOk();
        $row = collect($this->getJson('/api/app-data')->assertOk()->json('sales'))->firstWhere('id', $id);
        $this->assertEquals(700, $row['transport_cost']);
    }

    public function test_transport_cost_is_not_part_of_profit_and_loss(): void
    {
        $profit = app(ProfitService::class);
        $this->postJson('/api/sales', $this->finished())->assertCreated();
        $before = $profit->monthlyProfit(2026, 1);

        $id = Sale::sole()->id;
        $this->putJson("/api/sales/{$id}", $this->finished(['transport_cost' => 2500]))->assertOk();
        $after = $profit->monthlyProfit(2026, 1);

        $this->assertSame($before['total_sales'], $after['total_sales']);
        $this->assertSame($before['net_profit'], $after['net_profit']);
    }
}
