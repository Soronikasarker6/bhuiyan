<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Lets a payment name the charge it pays first.
 *
 * A Money Receipt with a transport cost writes a transport charge (a debit)
 * and one payment crediting the Grand Total. `charge_transaction_id` on that
 * payment points at its own charge, so allocation settles the charge first
 * and only the rest goes to invoices — the receipt amount, not the Grand
 * Total. It decides how a credit is attributed only; no debit, credit or
 * balance changes.
 *
 * Nullable: every other payment (and every receipt without transport) leaves
 * it empty and is allocated exactly as before. Receipts already carrying a
 * transport charge are linked here.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customer_transactions', function (Blueprint $t) {
            $t->foreignId('charge_transaction_id')->nullable()->after('reference_sale_id')
                ->constrained('customer_transactions')->nullOnDelete();
        });

        DB::table('trader_money_receipts')
            ->whereNotNull('customer_transaction_id')
            ->whereNotNull('transport_charge_transaction_id')
            ->orderBy('id')
            ->each(function ($receipt) {
                DB::table('customer_transactions')
                    ->where('id', $receipt->customer_transaction_id)
                    ->update(['charge_transaction_id' => $receipt->transport_charge_transaction_id]);
            });
    }

    public function down(): void
    {
        Schema::table('customer_transactions', function (Blueprint $t) {
            $t->dropConstrainedForeignId('charge_transaction_id');
        });
    }
};
