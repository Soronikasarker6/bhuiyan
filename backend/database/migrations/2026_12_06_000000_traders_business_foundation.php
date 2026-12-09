<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    /**
     * Bhuiyan Traders becomes its own business inside this application:
     * products, customers (and their receivables ledger), categories, the
     * company profile and settings are now per-company, exactly as accounts
     * and transactions already are (BelongsToCompany).
     *
     * Every existing row stays Bhuiyan Industry's — the column default — so
     * Industry's data is unchanged. Traders gets:
     *   - its own copy of the categories, and any Traders ledger entries that
     *     were filed under an Industry category are re-pointed to Traders'
     *     copy of the same name (their stored category_name is unchanged);
     *   - its own company profile, settings (1 TON ≈ 25 Feet, invoice prefix),
     *     and the five starting products;
     *   - TRADERS_* permissions, granted to the existing roles the same way
     *     Industry's are split (Admin all, Manager all but settings, Staff
     *     view + create), since production deploys never rerun RoleSeeder.
     */
    /** table => books column (customers.company already holds the customer's own company name). */
    private const SCOPED = [
        'products' => 'company',
        'customers' => 'business',
        'customer_transactions' => 'company',
        'categories' => 'company',
        'company_profiles' => 'company',
    ];

    private const PRODUCTS = [
        ['TR-34', '3/4 Size Limestone'],
        ['TR-16MM', '16mm Size Limestone'],
        ['TR-12', '1/2 Size Limestone'],
        ['TR-14', '1/4 Size Limestone'],
        ['TR-DUST', 'Dust'],
    ];

    public const PERMISSIONS = [
        'TRADERS_DASHBOARD_VIEW',
        'TRADERS_IMPORT_VIEW', 'TRADERS_IMPORT_CREATE', 'TRADERS_IMPORT_EDIT', 'TRADERS_IMPORT_DELETE',
        'TRADERS_EXPORT_VIEW', 'TRADERS_EXPORT_CREATE', 'TRADERS_EXPORT_EDIT', 'TRADERS_EXPORT_DELETE',
        'TRADERS_LEDGER_VIEW', 'TRADERS_LEDGER_CREATE', 'TRADERS_LEDGER_EDIT', 'TRADERS_LEDGER_DELETE',
        'TRADERS_REPORTS_VIEW',
        'TRADERS_SETTINGS_VIEW', 'TRADERS_SETTINGS_EDIT',
    ];

    public function up(): void
    {
        foreach (self::SCOPED as $table => $column) {
            Schema::table($table, function (Blueprint $t) use ($column) {
                $t->string($column, 20)->default('industry')->after('id')->index();
            });
        }

        // Product codes are unique per company, not across both businesses.
        Schema::table('products', function (Blueprint $t) {
            $t->dropUnique('products_code_unique');
            $t->unique(['company', 'code']);
            // Optional default selling/purchase rates (Traders' pricing settings).
            $t->decimal('default_price_per_ton', 15, 2)->nullable()->after('unit');
            $t->decimal('default_price_per_feet', 15, 2)->nullable()->after('default_price_per_ton');
        });

        Schema::create('company_settings', function (Blueprint $t) {
            $t->id();
            $t->string('company', 20)->index();
            $t->string('key', 60);
            $t->text('value')->nullable();
            $t->timestamps();
            $t->unique(['company', 'key']);
        });

        $now = now();

        // ---- categories: Traders' own copy, then re-point Traders entries
        $industryCategories = DB::table('categories')->where('company', 'industry')->get();
        $copies = []; // "direction|name" => traders category id
        foreach ($industryCategories->whereNull('deleted_at') as $c) {
            $copies[$c->direction.'|'.$c->name] = DB::table('categories')->insertGetId([
                'company' => 'traders', 'name' => $c->name, 'direction' => $c->direction,
                'expense_type' => $c->expense_type, 'created_at' => $now, 'updated_at' => $now,
            ]);
        }
        $byId = $industryCategories->keyBy('id');
        foreach (DB::table('transactions')->where('company', 'traders')->whereNotNull('category_id')->get(['id', 'category_id']) as $tx) {
            $old = $byId->get($tx->category_id);
            if (! $old) {
                continue; // already a Traders category
            }
            $key = $old->direction.'|'.$old->name;
            $copies[$key] ??= DB::table('categories')->insertGetId([
                'company' => 'traders', 'name' => $old->name, 'direction' => $old->direction,
                'expense_type' => $old->expense_type, 'created_at' => $now, 'updated_at' => $now,
            ]);
            DB::table('transactions')->where('id', $tx->id)->update(['category_id' => $copies[$key]]);
        }

        // ---- company profile: same proprietor details, Traders' own name
        $industry = DB::table('company_profiles')->where('company', 'industry')->first();
        DB::table('company_profiles')->insert([
            'company' => 'traders',
            'name' => 'BHUIYAN TRADERS',
            'tagline' => 'Limestone Import & Trading',
            'owner_name' => $industry->owner_name ?? '',
            'designation' => $industry->designation ?? '',
            'phone' => $industry->phone ?? '',
            'email' => $industry->email ?? '',
            'address' => $industry->address ?? '',
            'website' => '',
            'logo_path' => null,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        // ---- settings
        foreach (['feet_per_ton' => '25', 'invoice_prefix' => 'TRD', 'default_unit' => 'feet', 'pdf_footer_note' => ''] as $key => $value) {
            DB::table('company_settings')->insert(['company' => 'traders', 'key' => $key, 'value' => $value, 'created_at' => $now, 'updated_at' => $now]);
        }

        // ---- products
        foreach (self::PRODUCTS as [$code, $name]) {
            DB::table('products')->insert([
                'company' => 'traders', 'code' => $code, 'name' => $name, 'unit' => 'Ton',
                'active' => true, 'created_at' => $now, 'updated_at' => $now,
            ]);
        }

        // ---- permissions
        foreach (self::PERMISSIONS as $name) {
            Permission::firstOrCreate(['name' => $name, 'guard_name' => 'api']);
        }
        $grants = [
            'Admin' => self::PERMISSIONS,
            'Manager' => array_values(array_filter(self::PERMISSIONS, fn ($p) => ! str_starts_with($p, 'TRADERS_SETTINGS_'))),
            'Staff' => array_values(array_filter(self::PERMISSIONS, fn ($p) => ! str_starts_with($p, 'TRADERS_SETTINGS_')
                && (str_ends_with($p, '_VIEW') || str_ends_with($p, '_CREATE')))),
        ];
        foreach ($grants as $roleName => $permissions) {
            Role::where('name', $roleName)->where('guard_name', 'api')->first()?->givePermissionTo($permissions);
        }
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        // Re-point Traders ledger entries to Industry categories of the same name.
        $industry = DB::table('categories')->where('company', 'industry')->get()->keyBy(fn ($c) => $c->direction.'|'.$c->name);
        $traders = DB::table('categories')->where('company', 'traders')->get()->keyBy('id');
        foreach (DB::table('transactions')->where('company', 'traders')->whereNotNull('category_id')->get(['id', 'category_id']) as $tx) {
            $copy = $traders->get($tx->category_id);
            $target = $copy ? $industry->get($copy->direction.'|'.$copy->name) : null;
            DB::table('transactions')->where('id', $tx->id)->update(['category_id' => $target?->id]);
        }

        foreach (['customer_transactions', 'customers', 'products', 'categories', 'company_profiles'] as $table) {
            DB::table($table)->where(self::SCOPED[$table], 'traders')->delete();
        }
        Schema::dropIfExists('company_settings');

        Schema::table('products', function (Blueprint $t) {
            $t->dropUnique(['company', 'code']);
            $t->dropColumn(['default_price_per_ton', 'default_price_per_feet']);
            $t->unique('code');
        });
        foreach (self::SCOPED as $table => $column) {
            Schema::table($table, function (Blueprint $t) use ($table, $column) {
                $t->dropIndex("{$table}_{$column}_index");
                $t->dropColumn($column);
            });
        }
        // Permissions are left in place (revoking could strip access an Admin relied on).
    }
};
