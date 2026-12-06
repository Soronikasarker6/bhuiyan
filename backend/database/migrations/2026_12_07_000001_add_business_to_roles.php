<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * `roles.business`: null = a shared role (the seeded Admin/Manager/Staff and
 * every existing role) — Industry's Roles tab manages it as before, and
 * Traders' Roles tab may change only its TRADERS_* permissions. 'traders' = a
 * role created in Traders Settings → Roles; Industry never sees it.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('roles', function (Blueprint $t) {
            $t->string('business', 20)->nullable()->after('guard_name');
        });
    }

    public function down(): void
    {
        Schema::table('roles', function (Blueprint $t) {
            $t->dropColumn('business');
        });
    }
};
