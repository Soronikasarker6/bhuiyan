<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** Most Traders products are measured in Feet, so new import/export lines start in Feet. */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('company_settings')
            ->where('company', 'traders')->where('key', 'default_unit')
            ->update(['value' => 'feet', 'updated_at' => now()]);
    }

    public function down(): void
    {
        DB::table('company_settings')
            ->where('company', 'traders')->where('key', 'default_unit')
            ->update(['value' => 'ton', 'updated_at' => now()]);
    }
};
