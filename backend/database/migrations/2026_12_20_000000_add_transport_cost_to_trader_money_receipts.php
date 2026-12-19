<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Optional transport cost on a Money Receipt (Bhuiyan Traders and Bhuiyan Industry).
 *
 * The customer pays the receipt amount plus the transport cost (the Grand
 * Total). The transport cost is charged to the customer as its own debit row
 * (`transport_charge_transaction_id`), and the receipt's one payment credits
 * the Grand Total, so the customer's due drops by the receipt amount only.
 * Posting writes one Cash In for the Grand Total.
 *
 * Both columns are nullable, so every existing receipt (Traders and Industry)
 * keeps exactly the figures it had: no transport, Grand Total = amount.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('trader_money_receipts', function (Blueprint $t) {
            $t->decimal('transport_cost', 15, 2)->nullable()->after('amount');
            $t->foreignId('transport_charge_transaction_id')->nullable()->after('customer_transaction_id')
                ->constrained('customer_transactions')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('trader_money_receipts', function (Blueprint $t) {
            $t->dropConstrainedForeignId('transport_charge_transaction_id');
            $t->dropColumn('transport_cost');
        });
    }
};
