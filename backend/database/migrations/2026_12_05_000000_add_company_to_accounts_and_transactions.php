<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Bhuiyan Traders keeps its own Cash & Bank Ledger. Rather than a second
     * pair of tables (and a second copy of every ledger rule), accounts and
     * transactions carry the company they belong to; App\Models\Concerns\
     * BelongsToCompany scopes every query to one company.
     *
     * Every existing row is Bhuiyan Industry's (the column default), so the
     * Industry books are untouched. Bhuiyan Traders starts with its own
     * protected Cash account, mirroring Industry's system Cash account.
     * Categories stay shared — they are labels, not money.
     */
    public function up(): void
    {
        foreach (['accounts', 'transactions'] as $table) {
            Schema::table($table, function (Blueprint $t) {
                $t->string('company', 20)->default('industry')->after('id')->index();
            });
        }

        $exists = DB::table('accounts')->where('company', 'traders')->where('system', true)->exists();
        if (! $exists) {
            DB::table('accounts')->insert([
                'company' => 'traders',
                'name' => 'Cash',
                'kind' => 'cash',
                'system' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function down(): void
    {
        // Traders' rows only make sense with the column; remove them first so
        // rolling back cannot fold them into Bhuiyan Industry's books.
        DB::table('transactions')->where('company', 'traders')->delete();
        DB::table('accounts')->where('company', 'traders')->delete();

        foreach (['accounts', 'transactions'] as $table) {
            Schema::table($table, function (Blueprint $t) use ($table) {
                $t->dropIndex("{$table}_company_index");
                $t->dropColumn('company');
            });
        }
    }
};
