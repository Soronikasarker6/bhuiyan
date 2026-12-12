<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Bhuiyan Traders: optional NV No. and Truck No. on imports and on export
 * invoices. Nullable, so every existing record stays as it is (shown as "—").
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('trader_imports', function (Blueprint $t) {
            $t->string('nv_no', 60)->nullable()->after('boat_name')->index();
            $t->string('truck_no', 40)->nullable()->after('nv_no')->index();
        });
        Schema::table('trader_exports', function (Blueprint $t) {
            $t->string('nv_no', 60)->nullable()->after('customer_id')->index();
            $t->string('truck_no', 40)->nullable()->after('nv_no')->index();
        });
    }

    public function down(): void
    {
        foreach (['trader_imports', 'trader_exports'] as $table) {
            Schema::table($table, function (Blueprint $t) use ($table) {
                $t->dropIndex("{$table}_nv_no_index");
                $t->dropIndex("{$table}_truck_no_index");
                $t->dropColumn(['nv_no', 'truck_no']);
            });
        }
    }
};
