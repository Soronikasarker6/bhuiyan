<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Bhuiyan Traders: optional transport cost on an export invoice.
 *
 * A figure recorded with the sale and shown beside it — never part of the
 * invoice total, the customer's due or any Cash & Bank entry. Nullable, so
 * every existing invoice stays as it is (shown as "—").
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('trader_exports', function (Blueprint $t) {
            $t->decimal('transport_cost', 15, 2)->nullable()->after('total');
        });
    }

    public function down(): void
    {
        Schema::table('trader_exports', function (Blueprint $t) {
            $t->dropColumn('transport_cost');
        });
    }
};
