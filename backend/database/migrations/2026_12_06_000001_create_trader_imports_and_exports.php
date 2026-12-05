<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Bhuiyan Traders' Import and Export (sales) records.
     *
     * TON and Feet: each record is billed in ONE unit (`unit`), and its total
     * is always quantity-in-that-unit × that unit's price. The other unit is
     * either an *estimate* (from the Feet-per-TON factor, snapshotted in
     * `feet_per_ton`) or an actual measurement the user typed — the
     * `*_estimated` flags say which, so reports never mix the two or add a
     * converted quantity to an actual one.
     *
     * Money: an import's optional "paid now" is a Traders Cash Out
     * (`transactions.trader_import_id`); an export invoice debits the
     * customer's receivables ledger and its optional "paid now" is a customer
     * payment (`customer_transactions.trader_export_id`), exactly like an
     * Industry sale — but in Traders' books.
     */
    public function up(): void
    {
        Schema::create('trader_imports', function (Blueprint $t) {
            $t->id();
            $t->string('company', 20)->default('traders')->index();
            $t->date('date')->index();
            $t->string('boat_name', 120);
            $t->enum('unit', ['ton', 'feet']);
            $t->decimal('ton', 14, 3)->nullable();
            $t->decimal('feet', 14, 3)->nullable();
            $t->boolean('ton_estimated')->default(false);
            $t->boolean('feet_estimated')->default(false);
            $t->decimal('price_per_ton', 15, 2)->nullable();
            $t->decimal('price_per_feet', 15, 2)->nullable();
            $t->decimal('total', 15, 2);
            $t->decimal('feet_per_ton', 10, 4);
            $t->text('notes')->nullable();
            $t->foreignId('voided_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $t->string('void_reason')->nullable();
            $t->timestamps();
            $t->softDeletes();
        });

        Schema::create('trader_exports', function (Blueprint $t) {
            $t->id();
            $t->string('company', 20)->default('traders')->index();
            $t->string('invoice_no', 40);
            $t->date('date')->index();
            $t->foreignId('customer_id')->constrained('customers')->restrictOnDelete();
            $t->decimal('total', 15, 2);
            $t->text('notes')->nullable();
            $t->foreignId('voided_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $t->string('void_reason')->nullable();
            $t->timestamps();
            $t->softDeletes();
            $t->unique(['company', 'invoice_no']);
        });

        Schema::create('trader_export_items', function (Blueprint $t) {
            $t->id();
            $t->foreignId('trader_export_id')->constrained('trader_exports')->cascadeOnDelete();
            $t->foreignId('product_id')->constrained('products')->restrictOnDelete();
            $t->enum('unit', ['ton', 'feet']);
            $t->decimal('ton', 14, 3)->nullable();
            $t->decimal('feet', 14, 3)->nullable();
            $t->boolean('ton_estimated')->default(false);
            $t->boolean('feet_estimated')->default(false);
            $t->decimal('rate', 15, 2); // price per the billed unit
            $t->decimal('line_total', 15, 2);
            $t->decimal('feet_per_ton', 10, 4);
            $t->timestamps();
        });

        Schema::table('transactions', function (Blueprint $t) {
            $t->foreignId('trader_import_id')->nullable()->after('customer_transaction_id')
                ->constrained('trader_imports')->nullOnDelete();
        });
        Schema::table('customer_transactions', function (Blueprint $t) {
            $t->foreignId('trader_export_id')->nullable()->after('reference_sale_id')
                ->constrained('trader_exports')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('customer_transactions', function (Blueprint $t) {
            $t->dropConstrainedForeignId('trader_export_id');
        });
        Schema::table('transactions', function (Blueprint $t) {
            $t->dropConstrainedForeignId('trader_import_id');
        });
        Schema::dropIfExists('trader_export_items');
        Schema::dropIfExists('trader_exports');
        Schema::dropIfExists('trader_imports');
    }
};
