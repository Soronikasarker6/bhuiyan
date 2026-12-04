<?php

namespace App\Support;

/**
 * The single source of truth for every permission name in the system —
 * mirrored verbatim on the frontend at src/constants/permissions.ts.
 *
 * Naming convention adapted from the V12 project (D:\shopfloor-suite):
 * MODULE_RESOURCE_ACTION in SCREAMING_SNAKE_CASE, seeded via
 * Permission::firstOrCreate(). `USERS_EDIT` (profile fields) and
 * `USERS_ROLE_ASSIGNMENT_EDIT` (which roles a user holds) are deliberately
 * split, exactly as V12 splits them — that split is what stops a user who
 * can edit users from also being able to grant themselves a higher role.
 */
class Permissions
{
    public const DASHBOARD_VIEW = 'DASHBOARD_VIEW';

    public const RAW_MATERIAL_VIEW = 'RAW_MATERIAL_VIEW';
    public const RAW_MATERIAL_CREATE = 'RAW_MATERIAL_CREATE';
    public const RAW_MATERIAL_EDIT = 'RAW_MATERIAL_EDIT';
    public const RAW_MATERIAL_DELETE = 'RAW_MATERIAL_DELETE';

    /** Reverse a wastage entry inside a closed shipment cycle, where delete is refused. Admin-only — see RoleSeeder. */
    public const RAW_MATERIAL_REVERSE = 'RAW_MATERIAL_REVERSE';

    /**
     * Reopen a closed shipment cycle — unfreezing figures that were reported
     * final. Admin-only (see RoleSeeder), for exceptional cases such as a cycle
     * closed by mistake; closing stays under RAW_MATERIAL_EDIT.
     */
    public const RAW_MATERIAL_REOPEN = 'RAW_MATERIAL_REOPEN';

    public const PRODUCTION_VIEW = 'PRODUCTION_VIEW';
    public const PRODUCTION_CREATE = 'PRODUCTION_CREATE';
    public const PRODUCTION_EDIT = 'PRODUCTION_EDIT';
    public const PRODUCTION_DELETE = 'PRODUCTION_DELETE';

    /** Reverse a production entry inside a closed shipment cycle, where edit/delete are refused. Admin-only — see RoleSeeder. */
    public const PRODUCTION_REVERSE = 'PRODUCTION_REVERSE';

    public const SALES_VIEW = 'SALES_VIEW';
    public const SALES_CREATE = 'SALES_CREATE';
    public const SALES_EDIT = 'SALES_EDIT';
    public const SALES_DELETE = 'SALES_DELETE';
    public const SALES_RATE_VIEW = 'SALES_RATE_VIEW';

    /**
     * Reverse a sale that can no longer be edited or deleted (a raw material
     * sale inside a closed shipment cycle). Admin-only — see RoleSeeder.
     */
    public const SALES_REVERSE = 'SALES_REVERSE';

    public const CUSTOMERS_VIEW = 'CUSTOMERS_VIEW';
    public const CUSTOMERS_CREATE = 'CUSTOMERS_CREATE';
    public const CUSTOMERS_EDIT = 'CUSTOMERS_EDIT';
    public const CUSTOMERS_DELETE = 'CUSTOMERS_DELETE';

    public const CUSTOMER_LEDGER_VIEW = 'CUSTOMER_LEDGER_VIEW';

    /**
     * The owner's *private* bookkeeping ledger — a different thing entirely
     * from CUSTOMER_LEDGER_VIEW above, which is the operational receivables
     * ledger everyone working the yard needs.
     *
     * Deliberately one section-level permission covering view/create/edit/
     * delete rather than four: this is one person's own book, so "can open
     * it" and "can write in it" are the same question. Admin-only, like
     * AUDIT_VIEW, and excluded from Manager and Staff in RoleSeeder.
     */
    public const CUSTOMER_INTERNAL_LEDGER_VIEW = 'CUSTOMER_INTERNAL_LEDGER_VIEW';

    public const CASH_IN_VIEW = 'CASH_IN_VIEW';
    public const CASH_IN_CREATE = 'CASH_IN_CREATE';
    public const CASH_IN_EDIT = 'CASH_IN_EDIT';
    public const CASH_IN_DELETE = 'CASH_IN_DELETE';

    public const LEDGER_VIEW = 'LEDGER_VIEW';
    public const LEDGER_CREATE = 'LEDGER_CREATE';
    public const LEDGER_EDIT = 'LEDGER_EDIT';
    public const LEDGER_DELETE = 'LEDGER_DELETE';

    public const CLOSING_VIEW = 'CLOSING_VIEW';
    public const CLOSING_CREATE = 'CLOSING_CREATE';

    public const PROFIT_VIEW = 'PROFIT_VIEW';
    public const PROFIT_EDIT = 'PROFIT_EDIT';

    public const REPORTS_VIEW = 'REPORTS_VIEW';

    public const SETTINGS_VIEW = 'SETTINGS_VIEW';
    public const SETTINGS_EDIT = 'SETTINGS_EDIT';

    public const USERS_VIEW = 'USERS_VIEW';
    public const USERS_CREATE = 'USERS_CREATE';
    public const USERS_EDIT = 'USERS_EDIT';
    public const USERS_DELETE = 'USERS_DELETE';
    public const USERS_ROLE_ASSIGNMENT_EDIT = 'USERS_ROLE_ASSIGNMENT_EDIT';

    public const ROLES_VIEW = 'ROLES_VIEW';
    public const ROLES_EDIT = 'ROLES_EDIT';

    /**
     * The system-wide audit trail — Admin only, and deliberately not part of
     * any single module's permission set. Audit records carry every other
     * module's before/after values, so holding this is equivalent to read
     * access across the whole system (confidential sale rates, payroll
     * amounts, user changes). RoleSeeder grants it to Admin and to nobody
     * else: a Manager's actions are recorded, but a Manager cannot read the
     * recording.
     */
    public const AUDIT_VIEW = 'AUDIT_VIEW';

    /**
     * The Backup console (/backup): run a backup, connect Google Drive, and download
     * complete backups of the whole database. A downloaded backup is every
     * record in the system, so — like AUDIT_VIEW — Admin only (RoleSeeder,
     * and granted on deploy by the 2026_12_01_000000 migration).
     */
    public const BACKUP_MANAGE = 'BACKUP_MANAGE';

    /** @return list<string> every permission name, for seeding and the role editor's checklist. */
    public static function all(): array
    {
        $reflection = new \ReflectionClass(self::class);

        return array_values($reflection->getConstants());
    }
}
