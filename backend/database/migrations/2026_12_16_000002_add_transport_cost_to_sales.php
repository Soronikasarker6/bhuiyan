<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Bhuiyan Industry: optional transport cost on a sale (finished product or
 * raw material).
 *
 * A figure recorded with the sale and shown beside it — never part of the
 * invoice total, the customer's due, any Cash & Bank entry or Profit & Loss
 * (a transport payment is entered in Cash & Bank as its own Cash Out, which
 * P&L already counts). Nullable, so every existing sale stays as it is.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sales', function (Blueprint $table) {
            $table->decimal('transport_cost', 14, 2)->nullable()->after('paid_at_sale');
        });
    }

    public function down(): void
    {
        Schema::table('sales', function (Blueprint $table) {
            $table->dropColumn('transport_cost');
        });
    }
};
