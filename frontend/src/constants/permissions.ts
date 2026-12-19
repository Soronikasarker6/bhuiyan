/**
 * Mirrors backend/app/Support/Permissions.php verbatim — one name per
 * permission, MODULE_ACTION in SCREAMING_SNAKE_CASE (the naming convention
 * carried over from the V12 project). Every check in the frontend goes
 * through `useAuth().isPermissionValid(...)` against these constants, never
 * a raw string, so a typo fails to compile rather than silently always
 * denying (or worse, always allowing) access.
 */
export const PERMISSIONS = {
  DASHBOARD_VIEW: 'DASHBOARD_VIEW',

  RAW_MATERIAL_VIEW: 'RAW_MATERIAL_VIEW',
  RAW_MATERIAL_CREATE: 'RAW_MATERIAL_CREATE',
  RAW_MATERIAL_EDIT: 'RAW_MATERIAL_EDIT',
  RAW_MATERIAL_DELETE: 'RAW_MATERIAL_DELETE',
  /** Admin-only — reverse a wastage entry inside a closed shipment cycle. */
  RAW_MATERIAL_REVERSE: 'RAW_MATERIAL_REVERSE',
  /** Admin-only — reopen a closed shipment cycle (with a reason). Closing stays under RAW_MATERIAL_EDIT. */
  RAW_MATERIAL_REOPEN: 'RAW_MATERIAL_REOPEN',

  PRODUCTION_VIEW: 'PRODUCTION_VIEW',
  PRODUCTION_CREATE: 'PRODUCTION_CREATE',
  PRODUCTION_EDIT: 'PRODUCTION_EDIT',
  PRODUCTION_DELETE: 'PRODUCTION_DELETE',
  /** Admin-only — reverse a production entry inside a closed shipment cycle. */
  PRODUCTION_REVERSE: 'PRODUCTION_REVERSE',

  SALES_VIEW: 'SALES_VIEW',
  SALES_CREATE: 'SALES_CREATE',
  SALES_EDIT: 'SALES_EDIT',
  SALES_DELETE: 'SALES_DELETE',
  SALES_RATE_VIEW: 'SALES_RATE_VIEW',
  /** Admin-only — reverse a sale that can no longer be edited or deleted (raw material sale in a closed shipment cycle). */
  SALES_REVERSE: 'SALES_REVERSE',

  CUSTOMERS_VIEW: 'CUSTOMERS_VIEW',
  CUSTOMERS_CREATE: 'CUSTOMERS_CREATE',
  CUSTOMERS_EDIT: 'CUSTOMERS_EDIT',
  CUSTOMERS_DELETE: 'CUSTOMERS_DELETE',

  CUSTOMER_LEDGER_VIEW: 'CUSTOMER_LEDGER_VIEW',

  /**
   * The owner's *private* bookkeeping ledger — a different thing entirely
   * from CUSTOMER_LEDGER_VIEW above, which is the operational receivables
   * ledger everyone working the yard needs. One section-level permission
   * covers view/create/edit/delete: for a book belonging to one person,
   * "can open it" and "can write in it" are the same question. Admin-only,
   * and enforced server-side on every route.
   */
  CUSTOMER_INTERNAL_LEDGER_VIEW: 'CUSTOMER_INTERNAL_LEDGER_VIEW',

  CASH_IN_VIEW: 'CASH_IN_VIEW',
  CASH_IN_CREATE: 'CASH_IN_CREATE',
  CASH_IN_EDIT: 'CASH_IN_EDIT',
  CASH_IN_DELETE: 'CASH_IN_DELETE',
  RECEIPTS_VIEW: 'RECEIPTS_VIEW',
  RECEIPTS_CREATE: 'RECEIPTS_CREATE',
  RECEIPTS_EDIT: 'RECEIPTS_EDIT',
  RECEIPTS_DELETE: 'RECEIPTS_DELETE',

  LEDGER_VIEW: 'LEDGER_VIEW',
  LEDGER_CREATE: 'LEDGER_CREATE',
  LEDGER_EDIT: 'LEDGER_EDIT',
  LEDGER_DELETE: 'LEDGER_DELETE',

  CLOSING_VIEW: 'CLOSING_VIEW',
  CLOSING_CREATE: 'CLOSING_CREATE',

  PROFIT_VIEW: 'PROFIT_VIEW',
  PROFIT_EDIT: 'PROFIT_EDIT',

  REPORTS_VIEW: 'REPORTS_VIEW',

  SETTINGS_VIEW: 'SETTINGS_VIEW',
  SETTINGS_EDIT: 'SETTINGS_EDIT',

  USERS_VIEW: 'USERS_VIEW',
  USERS_CREATE: 'USERS_CREATE',
  USERS_EDIT: 'USERS_EDIT',
  USERS_DELETE: 'USERS_DELETE',
  USERS_ROLE_ASSIGNMENT_EDIT: 'USERS_ROLE_ASSIGNMENT_EDIT',

  ROLES_VIEW: 'ROLES_VIEW',
  ROLES_EDIT: 'ROLES_EDIT',

  /**
   * Settings → Audit History. Admin-only: audit records carry every other
   * module's before/after values, so holding this is effectively read access
   * across the whole system. Seeded to the Admin role alone (backend
   * RoleSeeder) and enforced server-side on every audit route — hiding the
   * menu item here is a courtesy, never the control.
   */
  AUDIT_VIEW: 'AUDIT_VIEW',

  // ---- Bhuiyan Traders — a separate business; only users/sign-in are shared.
  // Mirrors backend Permissions.php; Industry permissions never open Traders.
  TRADERS_DASHBOARD_VIEW: 'TRADERS_DASHBOARD_VIEW',
  TRADERS_IMPORT_VIEW: 'TRADERS_IMPORT_VIEW',
  TRADERS_IMPORT_CREATE: 'TRADERS_IMPORT_CREATE',
  TRADERS_IMPORT_EDIT: 'TRADERS_IMPORT_EDIT',
  TRADERS_IMPORT_DELETE: 'TRADERS_IMPORT_DELETE',
  TRADERS_EXPORT_VIEW: 'TRADERS_EXPORT_VIEW',
  TRADERS_EXPORT_CREATE: 'TRADERS_EXPORT_CREATE',
  TRADERS_EXPORT_EDIT: 'TRADERS_EXPORT_EDIT',
  TRADERS_EXPORT_DELETE: 'TRADERS_EXPORT_DELETE',
  TRADERS_LEDGER_VIEW: 'TRADERS_LEDGER_VIEW',
  TRADERS_LEDGER_CREATE: 'TRADERS_LEDGER_CREATE',
  TRADERS_LEDGER_EDIT: 'TRADERS_LEDGER_EDIT',
  TRADERS_LEDGER_DELETE: 'TRADERS_LEDGER_DELETE',
  TRADERS_REPORTS_VIEW: 'TRADERS_REPORTS_VIEW',
  TRADERS_RECEIPTS_VIEW: 'TRADERS_RECEIPTS_VIEW',
  TRADERS_RECEIPTS_CREATE: 'TRADERS_RECEIPTS_CREATE',
  TRADERS_RECEIPTS_EDIT: 'TRADERS_RECEIPTS_EDIT',
  TRADERS_RECEIPTS_DELETE: 'TRADERS_RECEIPTS_DELETE',
  TRADERS_STOCK_OVERRIDE: 'TRADERS_STOCK_OVERRIDE',
  TRADERS_SETTINGS_VIEW: 'TRADERS_SETTINGS_VIEW',
  TRADERS_SETTINGS_EDIT: 'TRADERS_SETTINGS_EDIT',
  /** Bhuiyan Traders' own Audit History — Admin-only, like AUDIT_VIEW is for Industry. */
  TRADERS_AUDIT_VIEW: 'TRADERS_AUDIT_VIEW',
} as const

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS]

/** All permission names, grouped by module — the shape the Role editor's checklist renders. */
export const PERMISSION_GROUPS: Array<{ label: string; permissions: Permission[] }> = [
  { label: 'Dashboard', permissions: [PERMISSIONS.DASHBOARD_VIEW] },
  {
    label: 'Raw Material',
    permissions: [
      PERMISSIONS.RAW_MATERIAL_VIEW,
      PERMISSIONS.RAW_MATERIAL_CREATE,
      PERMISSIONS.RAW_MATERIAL_EDIT,
      PERMISSIONS.RAW_MATERIAL_DELETE,
      PERMISSIONS.RAW_MATERIAL_REVERSE,
      PERMISSIONS.RAW_MATERIAL_REOPEN,
    ],
  },
  {
    label: 'Production',
    permissions: [
      PERMISSIONS.PRODUCTION_VIEW,
      PERMISSIONS.PRODUCTION_CREATE,
      PERMISSIONS.PRODUCTION_EDIT,
      PERMISSIONS.PRODUCTION_DELETE,
      PERMISSIONS.PRODUCTION_REVERSE,
    ],
  },
  {
    label: 'Sales',
    permissions: [
      PERMISSIONS.SALES_VIEW,
      PERMISSIONS.SALES_CREATE,
      PERMISSIONS.SALES_EDIT,
      PERMISSIONS.SALES_DELETE,
      PERMISSIONS.SALES_RATE_VIEW,
      PERMISSIONS.SALES_REVERSE,
    ],
  },
  {
    label: 'Customers',
    permissions: [
      PERMISSIONS.CUSTOMERS_VIEW,
      PERMISSIONS.CUSTOMERS_CREATE,
      PERMISSIONS.CUSTOMERS_EDIT,
      PERMISSIONS.CUSTOMERS_DELETE,
      PERMISSIONS.CUSTOMER_LEDGER_VIEW,
    ],
  },
  {
    label: 'Cash In',
    permissions: [
      PERMISSIONS.CASH_IN_VIEW,
      PERMISSIONS.CASH_IN_CREATE,
      PERMISSIONS.CASH_IN_EDIT,
      PERMISSIONS.CASH_IN_DELETE,
    ],
  },
  {
    label: 'Money Receipts',
    permissions: [PERMISSIONS.RECEIPTS_VIEW, PERMISSIONS.RECEIPTS_CREATE, PERMISSIONS.RECEIPTS_EDIT, PERMISSIONS.RECEIPTS_DELETE],
  },
  {
    label: 'Cash & Bank Ledger',
    permissions: [
      PERMISSIONS.LEDGER_VIEW,
      PERMISSIONS.LEDGER_CREATE,
      PERMISSIONS.LEDGER_EDIT,
      PERMISSIONS.LEDGER_DELETE,
    ],
  },
  { label: 'Monthly Closing', permissions: [PERMISSIONS.CLOSING_VIEW, PERMISSIONS.CLOSING_CREATE] },
  { label: 'Profit & Loss', permissions: [PERMISSIONS.PROFIT_VIEW, PERMISSIONS.PROFIT_EDIT] },
  { label: 'Reports', permissions: [PERMISSIONS.REPORTS_VIEW] },
  { label: 'Settings', permissions: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.SETTINGS_EDIT] },
  {
    label: 'Users',
    permissions: [
      PERMISSIONS.USERS_VIEW,
      PERMISSIONS.USERS_CREATE,
      PERMISSIONS.USERS_EDIT,
      PERMISSIONS.USERS_DELETE,
      PERMISSIONS.USERS_ROLE_ASSIGNMENT_EDIT,
    ],
  },
  { label: 'Roles', permissions: [PERMISSIONS.ROLES_VIEW, PERMISSIONS.ROLES_EDIT] },
  { label: 'Audit History', permissions: [PERMISSIONS.AUDIT_VIEW] },
  // Its own group, not folded into Customers: granting it is a much bigger
  // decision than any of the operational customer permissions, and the role
  // editor should not let it be ticked by accident alongside them.
  { label: 'Customer Ledger (Private)', permissions: [PERMISSIONS.CUSTOMER_INTERNAL_LEDGER_VIEW] },
  // Bhuiyan Traders — its own groups, so granting Traders access is a separate, deliberate choice.
  { label: 'Traders — Dashboard & Reports', permissions: [PERMISSIONS.TRADERS_DASHBOARD_VIEW, PERMISSIONS.TRADERS_REPORTS_VIEW] },
  {
    label: 'Traders — Import',
    permissions: [PERMISSIONS.TRADERS_IMPORT_VIEW, PERMISSIONS.TRADERS_IMPORT_CREATE, PERMISSIONS.TRADERS_IMPORT_EDIT, PERMISSIONS.TRADERS_IMPORT_DELETE],
  },
  {
    label: 'Traders — Export',
    permissions: [PERMISSIONS.TRADERS_EXPORT_VIEW, PERMISSIONS.TRADERS_EXPORT_CREATE, PERMISSIONS.TRADERS_EXPORT_EDIT, PERMISSIONS.TRADERS_EXPORT_DELETE],
  },
  {
    label: 'Traders — Cash & Bank Ledger',
    permissions: [PERMISSIONS.TRADERS_LEDGER_VIEW, PERMISSIONS.TRADERS_LEDGER_CREATE, PERMISSIONS.TRADERS_LEDGER_EDIT, PERMISSIONS.TRADERS_LEDGER_DELETE],
  },
  {
    label: 'Traders — Money Receipts',
    permissions: [PERMISSIONS.TRADERS_RECEIPTS_VIEW, PERMISSIONS.TRADERS_RECEIPTS_CREATE, PERMISSIONS.TRADERS_RECEIPTS_EDIT, PERMISSIONS.TRADERS_RECEIPTS_DELETE],
  },
  // Selling past the available stock, with a reason (audited). Admin by default; its own group so it is granted on purpose.
  { label: 'Traders — Stock override', permissions: [PERMISSIONS.TRADERS_STOCK_OVERRIDE] },
  { label: 'Traders — Settings', permissions: [PERMISSIONS.TRADERS_SETTINGS_VIEW, PERMISSIONS.TRADERS_SETTINGS_EDIT] },
  { label: 'Traders — Audit History', permissions: [PERMISSIONS.TRADERS_AUDIT_VIEW] },
]

/** Bhuiyan Traders' own permissions — managed only in Traders Settings → Roles. */
export const isTradersPermission = (permission: string) => permission.startsWith('TRADERS_')

/** What Bhuiyan Industry's Roles tab offers — no Traders groups. */
export const INDUSTRY_PERMISSION_GROUPS = PERMISSION_GROUPS.filter((g) => g.permissions.every((p) => !isTradersPermission(p)))

/** What Traders' Roles tab offers. */
export const TRADERS_PERMISSION_GROUPS = PERMISSION_GROUPS.filter((g) => g.permissions.every(isTradersPermission))
