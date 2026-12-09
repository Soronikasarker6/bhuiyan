<?php

use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

/**
 * Money Receipts for Bhuiyan Industry. The table (trader_money_receipts) is
 * already company-scoped, so Industry rows simply carry company = 'industry';
 * only the Industry-side permissions are new.
 */
return new class extends Migration
{
    private const PERMISSIONS = ['RECEIPTS_VIEW', 'RECEIPTS_CREATE', 'RECEIPTS_EDIT', 'RECEIPTS_DELETE'];

    public function up(): void
    {
        foreach (self::PERMISSIONS as $name) {
            Permission::firstOrCreate(['name' => $name, 'guard_name' => 'api']);
        }
        $grants = [
            'Admin' => self::PERMISSIONS,
            'Manager' => self::PERMISSIONS,
            'Staff' => ['RECEIPTS_VIEW', 'RECEIPTS_CREATE'],
        ];
        foreach ($grants as $roleName => $permissions) {
            Role::where('name', $roleName)->where('guard_name', 'api')->first()?->givePermissionTo($permissions);
        }
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        Permission::whereIn('name', self::PERMISSIONS)->delete();
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }
};
