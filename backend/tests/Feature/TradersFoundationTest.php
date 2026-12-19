<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\CompanyProfile;
use App\Models\Customer;
use App\Models\Product;
use App\Models\User;
use App\Services\Traders\TradersSettings;
use App\Support\Company;
use App\Support\CompanyContext;
use App\Support\MissingCompanyContextException;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Tests\Concerns\ActsInEachBusiness;
use Tests\TestCase;

/**
 * Bhuiyan Traders as its own business: products, customers, categories,
 * company profile and settings are per-company; the only thing shared with
 * Bhuiyan Industry is the user account. Nothing falls back to a company
 * silently, and Traders permissions — never Industry ones — open Traders.
 */
class TradersFoundationTest extends TestCase
{
    use RefreshDatabase, ActsInEachBusiness;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);
    }

    private function as(string $role): User
    {
        $user = User::factory()->create();
        $user->assignRole($role);
        Sanctum::actingAs($user, [], 'sanctum');

        return $user;
    }

    private function traders(callable $fn): mixed
    {
        return app(CompanyContext::class)->run(Company::TRADERS, $fn);
    }

    // ------------------------------------------------------- no silent default

    public function test_company_scoped_data_with_no_company_set_fails_loudly(): void
    {
        app(CompanyContext::class)->clear();

        try {
            Product::count();
            $this->fail('A scoped query without a company must not run.');
        } catch (MissingCompanyContextException) {
            $this->assertTrue(true);
        } finally {
            app(CompanyContext::class)->set(Company::INDUSTRY);
        }
    }

    public function test_a_web_request_starts_without_a_company_and_each_api_group_sets_its_own(): void
    {
        // Console (and tests) start on Industry explicitly; the web binding does not.
        $this->assertNull((new CompanyContext)->currentOrNull());

        $this->as('Admin');
        $this->getJson('/api/products')->assertOk();                  // company:industry
        $this->getJson('/api/traders/products')->assertOk();          // company:traders
        $this->getJson('/api/public/company-profile')->assertSuccessful()->assertJsonPath('name', 'BHUIYAN INDUSTRY');
    }

    // --------------------------------------------------------- seeded Traders

    public function test_migration_seeds_traders_products_profile_settings_and_categories(): void
    {
        $this->assertEqualsCanonicalizing(
            ['3/4 Size Limestone', '16mm Size Limestone', '1/2 Size Limestone', '1/4 Size Limestone', 'Dust'],
            $this->traders(fn () => Product::pluck('name')->all()),
        );
        $this->assertSame(0, Product::count(), 'Industry has none of Traders\' products');
        $this->assertSame('BHUIYAN TRADERS', $this->traders(fn () => CompanyProfile::current()->name));
        $this->assertSame(25.0, $this->traders(fn () => app(TradersSettings::class)->feetPerTon()));
    }

    // -------------------------------------------------------------- isolation

    public function test_products_are_separate_and_codes_are_unique_per_company(): void
    {
        $this->as('Admin');
        $this->postJson('/api/products', ['name' => 'Grey Limestone', 'code' => 'TR-34', 'unit' => 'Ton'])->assertCreated();
        $this->postJson('/api/traders/products', ['name' => 'Dup', 'code' => 'TR-34', 'unit' => 'Ton'])->assertStatus(422);
        $id = $this->postJson('/api/traders/products', ['name' => 'Gravel', 'code' => 'TR-GRV', 'unit' => 'Ton', 'default_price_per_ton' => 2500.5, 'default_price_per_feet' => 110])->assertCreated()->json('id');

        $this->assertNotContains('Gravel', collect($this->getJson('/api/products')->json())->pluck('name')->all());
        $this->assertContains('Gravel', collect($this->getJson('/api/traders/products')->json())->pluck('name')->all());
        $this->putJson("/api/products/{$id}", ['name' => 'X', 'code' => 'X', 'unit' => 'Ton'])->assertNotFound();

        $this->putJson("/api/traders/products/{$id}", ['name' => 'Gravel', 'code' => 'TR-GRV', 'unit' => 'Ton', 'active' => false])->assertOk();
        $this->assertFalse($this->traders(fn () => Product::findOrFail($id)->active));
    }

    public function test_customers_are_separate_and_keep_their_own_company_name(): void
    {
        $this->as('Admin');
        $industryId = $this->postJson('/api/customers', ['name' => 'Dhaka Ceramics', 'company' => 'Dhaka Ceramics Ltd'])->assertCreated()->json('id');
        $tradersId = $this->postJson('/api/traders/customers', ['name' => 'Karim Builders', 'company' => 'Karim & Sons'])->assertCreated()->json('id');

        // The customer's own company name is untouched by the books column.
        $this->assertSame('Dhaka Ceramics Ltd', Customer::findOrFail($industryId)->company);
        $this->assertSame('Karim & Sons', $this->traders(fn () => Customer::findOrFail($tradersId))->company);
        $this->assertSame('traders', $this->traders(fn () => Customer::findOrFail($tradersId))->business);

        $this->assertSame(['Dhaka Ceramics'], collect($this->getJson('/api/customers')->json())->pluck('name')->all());
        $this->assertSame(['Karim Builders'], collect($this->getJson('/api/traders/customers')->json())->pluck('name')->all());
        $this->deleteJson("/api/traders/customers/{$industryId}")->assertNotFound();
    }

    public function test_categories_are_separate_and_industry_cannot_use_a_traders_category(): void
    {
        $this->as('Admin');
        $tradersCat = $this->postJson('/api/traders/categories', ['name' => 'Boat freight', 'direction' => 'out'])->assertCreated()->json('id');
        $this->assertNotContains('Boat freight', collect($this->getJson('/api/categories')->json())->pluck('name')->all());

        $cash = Account::create(['name' => 'Cash', 'kind' => 'cash', 'system' => true]);
        $this->postJson('/api/transactions', [
            'date' => '2026-12-01', 'account_id' => $cash->id, 'direction' => 'out', 'category_id' => $tradersCat, 'amount' => 10,
        ])->assertStatus(422)->assertJsonValidationErrors('category_id');
    }

    public function test_company_profiles_are_separate(): void
    {
        $this->as('Admin');
        $this->postJson('/api/traders/company-profile', ['name' => 'BHUIYAN TRADERS LTD', 'tagline' => 'Boats & stone'])->assertOk();

        $this->assertSame('BHUIYAN TRADERS LTD', $this->getJson('/api/traders/company-profile')->json('name'));
        $this->assertSame('BHUIYAN INDUSTRY', $this->getJson('/api/company-profile')->json('name'));
    }

    public function test_settings_validate_save_and_never_exist_for_industry(): void
    {
        $this->as('Admin');
        $this->putJson('/api/traders/settings', ['feet_per_ton' => 0, 'invoice_prefix' => 'trd!', 'default_unit' => 'kg'])
            ->assertStatus(422)->assertJsonValidationErrors(['feet_per_ton', 'invoice_prefix', 'default_unit']);

        $this->putJson('/api/traders/settings', ['feet_per_ton' => 24.5, 'invoice_prefix' => 'BT', 'default_unit' => 'feet', 'pdf_footer_note' => 'Thank you'])
            ->assertOk()->assertJson(['feet_per_ton' => 24.5, 'invoice_prefix' => 'BT', 'default_unit' => 'feet']);
        $this->assertSame(24.5, $this->getJson('/api/traders/bootstrap')->json('settings.feet_per_ton'));

        $this->expectException(\LogicException::class);
        app(TradersSettings::class)->all(); // Industry context
    }

    public function test_bootstrap_returns_only_traders_records(): void
    {
        $this->as('Admin');
        Customer::create(['name' => 'Industry Co']);
        $this->traders(fn () => Customer::create(['name' => 'Traders Co']));

        $data = $this->getJson('/api/traders/bootstrap')->assertOk()->json();
        $this->assertSame(['Traders Co'], collect($data['customers'])->pluck('name')->all());
        $this->assertCount(5, $data['products']);
        $this->assertSame('BHUIYAN TRADERS', $data['profile']['name']);
        $this->assertNotContains('Industry Co', collect($this->getJson('/api/traders/customers')->json())->pluck('name')->all());
    }

    // ------------------------------------------------------------ permissions

    public function test_traders_permissions_follow_the_industry_role_split(): void
    {
        $traders = fn (string $role) => Role::findByName($role, 'api')->permissions->pluck('name')
            ->filter(fn ($p) => str_starts_with($p, 'TRADERS_'))->sort()->values()->all();

        $this->assertCount(22, $traders('Admin'));
        // Overriding a stock shortage is Admin's by default; other roles only when granted.
        $this->assertContains('TRADERS_STOCK_OVERRIDE', $traders('Admin'));
        $this->assertNotContains('TRADERS_STOCK_OVERRIDE', $traders('Manager'));
        $this->assertNotContains('TRADERS_STOCK_OVERRIDE', $traders('Staff'));
        // Audit History stays Admin-only on Traders, as it is on Industry.
        $this->assertContains('TRADERS_AUDIT_VIEW', $traders('Admin'));
        $this->assertNotContains('TRADERS_AUDIT_VIEW', $traders('Manager'));
        $this->assertNotContains('TRADERS_AUDIT_VIEW', $traders('Staff'));
        $this->assertContains('TRADERS_RECEIPTS_EDIT', $traders('Manager'));
        $this->assertNotContains('TRADERS_RECEIPTS_EDIT', $traders('Staff'));
        $this->assertNotContains('TRADERS_SETTINGS_EDIT', $traders('Manager'));
        $this->assertContains('TRADERS_EXPORT_DELETE', $traders('Manager'));
        $this->assertContains('TRADERS_IMPORT_CREATE', $traders('Staff'));
        $this->assertNotContains('TRADERS_IMPORT_EDIT', $traders('Staff'));
        $this->assertNotContains('TRADERS_SETTINGS_VIEW', $traders('Staff'));
    }

    public function test_industry_permissions_alone_never_open_traders(): void
    {
        $user = User::factory()->create();
        $user->givePermissionTo(Permission::where('name', 'not like', 'TRADERS_%')->pluck('name')->all());
        Sanctum::actingAs($user, [], 'sanctum');

        $this->getJson('/api/app-data')->assertOk();
        foreach (['/api/traders/bootstrap', '/api/traders/products', '/api/traders/customers', '/api/traders/transactions', '/api/traders/settings'] as $url) {
            $this->getJson($url)->assertForbidden();
        }
    }

    public function test_manager_cannot_change_traders_settings_or_products(): void
    {
        $this->as('Manager');
        $this->getJson('/api/traders/bootstrap')->assertOk();
        $this->putJson('/api/traders/settings', ['feet_per_ton' => 30, 'invoice_prefix' => 'X', 'default_unit' => 'ton'])->assertForbidden();
        $this->postJson('/api/traders/products', ['name' => 'X', 'code' => 'X', 'unit' => 'Ton'])->assertForbidden();
        // Managers can add a customer from the export form.
        $this->postJson('/api/traders/customers', ['name' => 'Walk-in'])->assertCreated();
    }

    public function test_traders_logo_upload_never_touches_industry_logo(): void
    {
        \Illuminate\Support\Facades\Storage::fake('public');
        $this->as('Admin');

        $this->post('/api/traders/company-profile', [
            'name' => 'BHUIYAN TRADERS',
            'logo' => \Illuminate\Http\UploadedFile::fake()->image('traders.png', 64, 64),
        ], ['Accept' => 'application/json'])->assertOk();

        $traders = $this->getJson('/api/traders/company-profile')->json();
        $this->assertStringContainsString('/api/public/traders/company-logo', $traders['logo_url']);
        $this->assertNull($this->getJson('/api/company-profile')->json('logo_url'));
        $this->get('/api/public/traders/company-logo')->assertOk();
    }

    public function test_traders_customer_opening_balance_becomes_their_due_in_traders_books_only(): void
    {
        $this->as('Admin');
        $this->postJson('/api/traders/customers', ['name' => 'Old Debtor', 'opening_balance' => 12500])->assertCreated();

        $ledger = $this->getJson('/api/traders/bootstrap')->json('customerTransactions');
        $this->assertCount(1, $ledger);
        $this->assertSame('opening_balance', $ledger[0]['type']);
        $this->assertEquals(12500, $ledger[0]['debit']);
        $this->assertSame([], $this->getJson('/api/app-data')->json('customerTransactions'));
    }

    // ---------------------------------------------------- separate audit trails

    /** Each business reads only its own Audit History, and cannot open the other's rows by id. */
    public function test_audit_history_is_separate_for_each_business(): void
    {
        $audit = app(\App\Services\AuditLogger::class);
        $industryLog = app(CompanyContext::class)->run(Company::INDUSTRY, fn () => $audit->record('CashTransaction', 1, 'CREATE', ['record' => 'IND-ROW']));
        $tradersLog = $this->traders(fn () => $audit->record('CashTransaction', 2, 'CREATE', ['record' => 'TRD-ROW']));

        $this->assertSame('industry', $industryLog->company);
        $this->assertSame('traders', $tradersLog->company);

        $this->as('Admin');

        $industry = collect($this->getJson('/api/audit-logs')->assertOk()->json('data'))->pluck('record')->all();
        $traders = collect($this->getJson('/api/traders/audit-logs')->assertOk()->json('data'))->pluck('record')->all();

        $this->assertContains('IND-ROW', $industry);
        $this->assertNotContains('TRD-ROW', $industry);
        $this->assertContains('TRD-ROW', $traders);
        $this->assertNotContains('IND-ROW', $traders);

        $this->getJson("/api/audit-logs/{$tradersLog->id}")->assertNotFound();
        $this->getJson("/api/traders/audit-logs/{$industryLog->id}")->assertNotFound();
        $this->getJson("/api/traders/audit-logs/{$tradersLog->id}")->assertOk();
    }

    public function test_traders_audit_history_is_admin_only(): void
    {
        $this->as('Manager');
        $this->getJson('/api/traders/audit-logs')->assertForbidden();
    }
}
