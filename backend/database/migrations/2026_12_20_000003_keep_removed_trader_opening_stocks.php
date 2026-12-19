<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * A removed Bhuiyan Traders opening stock is kept, not erased: it is
 * soft-deleted with who removed it and why, like every other Traders record.
 *
 * One live opening per item is enforced by TradersOpeningStockService (under
 * a lock on the item), so the unique indexes give way to plain ones — a
 * removed opening and its replacement can then both stay in the table.
 *
 * Additive for data: no row is changed or removed.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('trader_opening_stocks', function (Blueprint $t) {
            $t->softDeletes();
            $t->foreignId('removed_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $t->string('removal_reason', 255)->nullable();
            $t->index(['company', 'raw_material_id']);
            $t->index(['company', 'product_id']);
        });
        Schema::table('trader_opening_stocks', function (Blueprint $t) {
            $t->dropUnique(['company', 'raw_material_id']);
            $t->dropUnique(['company', 'product_id']);
        });
    }

    public function down(): void
    {
        // Rolling back would erase removed openings: refuse while any exist.
        if (DB::table('trader_opening_stocks')->whereNotNull('deleted_at')->exists()) {
            throw new RuntimeException('Removed opening stocks exist; rolling back would delete them. Not rolled back.');
        }
        Schema::table('trader_opening_stocks', function (Blueprint $t) {
            $t->unique(['company', 'raw_material_id']);
            $t->unique(['company', 'product_id']);
        });
        Schema::table('trader_opening_stocks', function (Blueprint $t) {
            $t->dropIndex(['company', 'raw_material_id']);
            $t->dropIndex(['company', 'product_id']);
            $t->dropConstrainedForeignId('removed_by_user_id');
            $t->dropColumn(['removal_reason', 'deleted_at']);
        });
    }
};
