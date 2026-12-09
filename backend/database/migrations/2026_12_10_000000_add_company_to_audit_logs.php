<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

/**
 * Separate audit trails for Bhuiyan Industry and Bhuiyan Traders.
 *
 * Until now both businesses wrote to one trail, told apart only by the
 * "Bhuiyan Traders — " prefix on a Traders row's module. That prefix is what
 * the backfill reads, so every existing row lands in the right business.
 * Rows are written with the query builder on purpose: the AuditLog model
 * refuses every update, and this is a one-off classification, not an edit
 * of what any record says happened.
 *
 * Also adds TRADERS_AUDIT_VIEW, granted to Admin only — as AUDIT_VIEW is.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('audit_logs', function (Blueprint $t) {
            $t->string('company', 20)->nullable()->after('id')->index();
        });

        DB::table('audit_logs')->where('module', 'like', 'Bhuiyan Traders%')->update(['company' => 'traders']);
        // Sign-in / sign-out happen before a business is chosen — they stay unassigned.
        DB::table('audit_logs')->whereNull('company')->where('entity_type', '!=', 'Auth')->update(['company' => 'industry']);

        Permission::firstOrCreate(['name' => 'TRADERS_AUDIT_VIEW', 'guard_name' => 'api']);
        Role::where('name', 'Admin')->where('guard_name', 'api')->first()?->givePermissionTo('TRADERS_AUDIT_VIEW');
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        Schema::table('audit_logs', function (Blueprint $t) {
            $t->dropIndex(['company']);
            $t->dropColumn('company');
        });

        Permission::where('name', 'TRADERS_AUDIT_VIEW')->delete();
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }
};
