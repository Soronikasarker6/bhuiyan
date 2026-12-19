<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

/**
 * Bhuiyan Traders: raw material stock kept apart from finished goods stock,
 * plus opening stock and the export stock check.
 *
 * Additive only. Nothing existing is moved, rewritten or reclassified:
 *  - `trader_raw_materials`: what imports bring in (raw), seeded with Raw Limestone.
 *  - `trader_imports.raw_material_id`: set on imports recorded from now on.
 *    Imports recorded before this keep their product_id (or none) and stay
 *    counted as they are today ("Legacy — Pending Classification").
 *  - `trader_opening_stocks`: the counted balance of one raw material or one
 *    finished product at the start of its count date, TON and Feet each on
 *    their own (either may be left blank).
 *  - `trader_exports.stock_override_*`: who sold past the available stock,
 *    when, why, and the shortage they were shown.
 *  - TRADERS_STOCK_OVERRIDE: Admin by default; other roles get it only when
 *    granted in Traders Settings → Roles.
 */
return new class extends Migration
{
    private const PERMISSION = 'TRADERS_STOCK_OVERRIDE';

    public function up(): void
    {
        Schema::create('trader_raw_materials', function (Blueprint $t) {
            $t->id();
            $t->string('company', 20)->default('traders')->index();
            $t->string('code', 40);
            $t->string('name', 120);
            $t->boolean('active')->default(true);
            $t->timestamps();
            $t->unique(['company', 'code']);
        });
        $now = now();
        DB::table('trader_raw_materials')->insert([
            'company' => 'traders', 'code' => 'RAW-LS', 'name' => 'Raw Limestone', 'active' => true,
            'created_at' => $now, 'updated_at' => $now,
        ]);

        Schema::table('trader_imports', function (Blueprint $t) {
            $t->foreignId('raw_material_id')->nullable()->after('product_id')->constrained('trader_raw_materials')->restrictOnDelete();
        });

        Schema::create('trader_opening_stocks', function (Blueprint $t) {
            $t->id();
            $t->string('company', 20)->default('traders')->index();
            // Exactly one of the two is set (enforced by TradersOpeningStockService).
            $t->foreignId('raw_material_id')->nullable()->constrained('trader_raw_materials')->restrictOnDelete();
            $t->foreignId('product_id')->nullable()->constrained('products')->restrictOnDelete();
            // The balance at the start of this date: movements dated on or
            // after it are added; earlier ones are already in the count.
            $t->date('as_of');
            $t->decimal('ton', 15, 3)->nullable();
            $t->decimal('feet', 15, 3)->nullable();
            $t->string('remarks', 500)->nullable();
            $t->foreignId('created_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $t->foreignId('updated_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamps();
            $t->unique(['company', 'raw_material_id']);
            $t->unique(['company', 'product_id']);
        });

        Schema::table('trader_exports', function (Blueprint $t) {
            $t->string('stock_override_reason', 500)->nullable();
            $t->foreignId('stock_override_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamp('stock_override_at')->nullable();
            // The shortage shown when the override was given: product, unit, available, requested, deficit.
            $t->json('stock_shortage')->nullable();
        });

        Permission::firstOrCreate(['name' => self::PERMISSION, 'guard_name' => 'api']);
        Role::where('name', 'Admin')->where('guard_name', 'api')->first()?->givePermissionTo(self::PERMISSION);
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        // Never erase recorded business data by rolling back: refuse while any exists.
        $inUse = DB::table('trader_opening_stocks')->exists()
            || DB::table('trader_imports')->whereNotNull('raw_material_id')->exists()
            || DB::table('trader_exports')->whereNotNull('stock_override_reason')->exists();
        if ($inUse) {
            throw new RuntimeException('Traders raw/opening stock data exists; rolling back would delete it. Not rolled back.');
        }
        Schema::table('trader_exports', function (Blueprint $t) {
            $t->dropConstrainedForeignId('stock_override_by_user_id');
            $t->dropColumn(['stock_override_reason', 'stock_override_at', 'stock_shortage']);
        });
        Schema::dropIfExists('trader_opening_stocks');
        Schema::table('trader_imports', function (Blueprint $t) {
            $t->dropConstrainedForeignId('raw_material_id');
        });
        Schema::dropIfExists('trader_raw_materials');
        Permission::where('name', self::PERMISSION)->delete();
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }
};
