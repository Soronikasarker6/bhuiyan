<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Which product a Bhuiyan Traders import brought in, so stock can be counted
 * per product. Nullable: imports recorded before this have none and are shown
 * as "Not assigned" until edited; new imports must choose one.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('trader_imports', function (Blueprint $t) {
            $t->foreignId('product_id')->nullable()->after('boat_name')->constrained('products')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('trader_imports', function (Blueprint $t) {
            $t->dropConstrainedForeignId('product_id');
        });
    }
};
