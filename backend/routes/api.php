<?php

use App\Http\Controllers\Api\AccountController;
use App\Http\Controllers\Api\AppDataController;
use App\Http\Controllers\Api\AuditLogController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\BackupController;
use App\Http\Controllers\Api\CategoryController;
use App\Http\Controllers\Api\CompanyCostSelectionController;
use App\Http\Controllers\Api\CompanyProfileController;
use App\Http\Controllers\Api\CustomerController;
use App\Http\Controllers\Api\CustomerInternalLedgerController;
use App\Http\Controllers\Api\DashboardController;
use App\Http\Controllers\Api\LedgerClosingController;
use App\Http\Controllers\Api\MeshSizeController;
use App\Http\Controllers\Api\PermissionController;
use App\Http\Controllers\Api\ProductController;
use App\Http\Controllers\Api\ProductionEntryController;
use App\Http\Controllers\Api\ProductStockController;
use App\Http\Controllers\Api\RawMaterialController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\RoleController;
use App\Http\Controllers\Api\TraderMoneyReceiptController;
use App\Http\Controllers\Api\TraderOpeningStockController;
use App\Http\Controllers\Api\SaleController;
use App\Http\Controllers\Api\ShipmentController;
use App\Http\Controllers\Api\ShipmentCycleController;
use App\Http\Controllers\Api\TraderExportController;
use App\Http\Controllers\Api\TraderImportController;
use App\Http\Controllers\Api\TradersController;
use App\Http\Controllers\Api\TradersLedgerController;
use App\Http\Controllers\Api\TransactionController;
use App\Http\Controllers\Api\UnitOfMeasureController;
use App\Http\Controllers\Api\UserController;
use App\Http\Controllers\Api\WastageEntryController;
use App\Support\Permissions as P;
use Illuminate\Support\Facades\Route;

Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:login');
// Bhuiyan Traders' own sign-in: only Traders accounts (users.business = traders).
Route::post('/traders/login', [AuthController::class, 'login'])->middleware('throttle:login')->defaults('business', 'traders');

// Unauthenticated on purpose — the public landing page's Contact section
// reads this. Every field CompanyProfile carries (name, tagline, owner,
// phone/email/address/website, logo) is business identity meant to be
// public; nothing confidential ever lives on this model. The authenticated
// `company-profile` route below is untouched — this is a second, public
// door onto the exact same `CompanyProfile::current()` record, not a
// duplicate of it.
Route::get('/public/company-profile', [CompanyProfileController::class, 'show'])->middleware('company:industry');
Route::get('/public/company-logo', [CompanyProfileController::class, 'logo'])->middleware('company:industry');
Route::get('/public/traders/company-logo', [CompanyProfileController::class, 'logo'])->middleware('company:traders');

// Every route in here is held to the sign-in session policy (8-hour absolute
// lifetime, 60-minute idle timeout — config/auth.php `session`) by
// SessionPolicy, which Sanctum consults for every bearer token.
// `company:industry` — every route in here works on Bhuiyan Industry's books,
// stated explicitly rather than assumed (see CompanyContext). The Bhuiyan
// Traders group further down switches to `company:traders` for its prefix.
Route::middleware(['auth:sanctum', 'company:industry', 'account'])->group(function () {
    Route::post('/logout', [AuthController::class, 'logout']);
    Route::get('/me', [AuthController::class, 'me']);
    Route::post('/session/keep-alive', [AuthController::class, 'keepAlive']);

    // The shared read bootstrap every page needs — reachable by any
    // authenticated user; the frontend hides pages/nav/actions and every
    // mutating endpoint below is permission-gated, matching how this app's
    // spec describes "what the user can see" vs. "what the user can do".
    Route::get('/app-data', [AppDataController::class, 'index']);

    Route::apiResource('products', ProductController::class)->except('show')
        ->middlewareFor('index', 'permission:'.P::RAW_MATERIAL_VIEW)
        ->middlewareFor('store', 'permission:'.P::RAW_MATERIAL_CREATE)
        ->middlewareFor('update', 'permission:'.P::RAW_MATERIAL_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::RAW_MATERIAL_DELETE);

    Route::apiResource('mesh-sizes', MeshSizeController::class)->except('show')
        ->middlewareFor('index', 'permission:'.P::RAW_MATERIAL_VIEW)
        ->middlewareFor('store', 'permission:'.P::RAW_MATERIAL_CREATE)
        ->middlewareFor('update', 'permission:'.P::RAW_MATERIAL_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::RAW_MATERIAL_DELETE);

    Route::apiResource('units-of-measure', UnitOfMeasureController::class)->except('show')
        ->middlewareFor('index', 'permission:'.P::SETTINGS_VIEW)
        ->middlewareFor(['store', 'update'], 'permission:'.P::SETTINGS_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::SETTINGS_EDIT);

    Route::apiResource('accounts', AccountController::class)->except('show')
        ->middlewareFor('index', 'permission:'.P::SETTINGS_VIEW)
        ->middlewareFor(['store', 'update'], 'permission:'.P::SETTINGS_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::SETTINGS_EDIT);
    Route::get('accounts/{account}/balance', [AccountController::class, 'balance'])
        ->middleware('permission:'.P::SETTINGS_VIEW);

    // The one company-identity record every printed document reads —
    // see CompanyProfile::current(). POST (not PUT) because the logo
    // upload is multipart/form-data.
    Route::get('company-profile', [CompanyProfileController::class, 'show'])
        ->middleware('permission:'.P::SETTINGS_VIEW);
    Route::post('company-profile', [CompanyProfileController::class, 'update'])
        ->middleware('permission:'.P::SETTINGS_EDIT);

    Route::apiResource('categories', CategoryController::class)->except('show')
        ->middlewareFor('index', 'permission:'.P::SETTINGS_VIEW)
        ->middlewareFor(['store', 'update'], 'permission:'.P::SETTINGS_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::SETTINGS_EDIT);

    Route::apiResource('customers', CustomerController::class)
        ->middlewareFor(['index', 'show'], 'permission:'.P::CUSTOMERS_VIEW)
        ->middlewareFor('store', 'permission:'.P::CUSTOMERS_CREATE)
        ->middlewareFor('update', 'permission:'.P::CUSTOMERS_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::CUSTOMERS_DELETE);
    Route::get('customers/{customer}/ledger', [CustomerController::class, 'ledger'])
        ->middleware('permission:'.P::CUSTOMER_LEDGER_VIEW);
    Route::post('customers/{customer}/payments', [CustomerController::class, 'payments'])
        ->middleware('permission:'.P::CASH_IN_CREATE);
    Route::put('customers/{customer}/payments/{transaction}', [CustomerController::class, 'updatePayment'])
        ->middleware('permission:'.P::CASH_IN_EDIT);
    Route::delete('customers/{customer}/payments/{transaction}', [CustomerController::class, 'destroyPayment'])
        ->middleware('permission:'.P::CASH_IN_DELETE);

    // Money Receipts (Industry's books): credit the customer now, reach Cash & Bank only when posted.
    Route::get('money-receipts', [TraderMoneyReceiptController::class, 'index'])->middleware('permission:'.P::RECEIPTS_VIEW);
    Route::get('money-receipts/next-no', [TraderMoneyReceiptController::class, 'nextNo'])->middleware('permission:'.P::RECEIPTS_CREATE);
    Route::post('money-receipts', [TraderMoneyReceiptController::class, 'store'])->middleware('permission:'.P::RECEIPTS_CREATE);
    Route::put('money-receipts/{receipt}', [TraderMoneyReceiptController::class, 'update'])->middleware('permission:'.P::RECEIPTS_EDIT);
    Route::post('money-receipts/{receipt}/post', [TraderMoneyReceiptController::class, 'post'])->middleware('permission:'.P::RECEIPTS_EDIT);
    Route::post('money-receipts/{receipt}/cancel', [TraderMoneyReceiptController::class, 'cancel'])->middleware('permission:'.P::RECEIPTS_DELETE);
    Route::post('money-receipts/{receipt}/bounce', [TraderMoneyReceiptController::class, 'bounce'])->middleware('permission:'.P::RECEIPTS_DELETE);

    // ------------------------------------- Customer Ledger (Private)
    //
    // The owner's own bookkeeping — Admin only, enforced here rather than
    // anywhere in the frontend. One section-level permission covers the whole
    // section (§4 of the brief): reading this book and writing in it are the
    // same question for the one person it belongs to.
    //
    // Entirely separate from the operational `customers/{customer}/ledger`
    // route above, which Managers keep. Nothing on these routes reads or
    // writes sales, payments, cash, bank, stock or P&L.
    Route::middleware('permission:'.P::CUSTOMER_INTERNAL_LEDGER_VIEW)
        ->prefix('customer-internal-ledger')
        ->group(function () {
            Route::get('/', [CustomerInternalLedgerController::class, 'index']);
            Route::post('/', [CustomerInternalLedgerController::class, 'store']);
            Route::put('entries/{internalLedgerEntry}', [CustomerInternalLedgerController::class, 'update']);
            Route::delete('entries/{internalLedgerEntry}', [CustomerInternalLedgerController::class, 'destroy']);
            Route::put('openings/{customer}', [CustomerInternalLedgerController::class, 'setOpening']);
        });

    Route::middleware('permission:'.P::RAW_MATERIAL_VIEW)->group(function () {
        Route::get('raw-materials', [RawMaterialController::class, 'index']);
        Route::get('raw-materials/report', [RawMaterialController::class, 'report']);
        Route::get('raw-materials/{product}/stock', [RawMaterialController::class, 'stock']);
        Route::get('shipment-cycles', [ShipmentCycleController::class, 'index']);
    });
    // Cycle-level actions — close/reopen act on the shipment cycle itself,
    // not on one import entry, so they live apart from the `shipments`
    // (import entry) CRUD below.
    Route::post('shipment-cycles/{shipment}/close', [ShipmentCycleController::class, 'close'])
        ->middleware('permission:'.P::RAW_MATERIAL_EDIT);
    Route::post('shipment-cycles/{shipment}/reopen', [ShipmentCycleController::class, 'reopen'])
        ->middleware('permission:'.P::RAW_MATERIAL_REOPEN);

    Route::apiResource('shipments', ShipmentController::class)->except('show')
        ->middlewareFor('index', 'permission:'.P::RAW_MATERIAL_VIEW)
        ->middlewareFor('store', 'permission:'.P::RAW_MATERIAL_CREATE)
        ->middlewareFor('update', 'permission:'.P::RAW_MATERIAL_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::RAW_MATERIAL_DELETE);

    Route::apiResource('wastage-entries', WastageEntryController::class)->only(['index', 'store', 'destroy'])
        ->middlewareFor('index', 'permission:'.P::RAW_MATERIAL_VIEW)
        ->middlewareFor('store', 'permission:'.P::RAW_MATERIAL_CREATE)
        ->middlewareFor('destroy', 'permission:'.P::RAW_MATERIAL_DELETE);
    Route::post('wastage-entries/{wastageEntry}/reverse', [WastageEntryController::class, 'reverse'])
        ->middleware('permission:'.P::RAW_MATERIAL_REVERSE);

    Route::apiResource('production-entries', ProductionEntryController::class)->only(['index', 'store', 'update', 'destroy'])
        ->middlewareFor('index', 'permission:'.P::PRODUCTION_VIEW)
        ->middlewareFor('store', 'permission:'.P::PRODUCTION_CREATE)
        ->middlewareFor('update', 'permission:'.P::PRODUCTION_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::PRODUCTION_DELETE);
    Route::post('production-entries/{productionEntry}/reverse', [ProductionEntryController::class, 'reverse'])
        ->middleware('permission:'.P::PRODUCTION_REVERSE);
    Route::middleware('permission:'.P::PRODUCTION_VIEW)->group(function () {
        Route::get('products/{product}/mesh-stock', [ProductStockController::class, 'meshStock']);
        Route::get('products/{product}/stock-ledger', [ProductStockController::class, 'stockLedger']);
    });

    Route::get('sales/next-invoice-no', [SaleController::class, 'nextInvoiceNo'])
        ->middleware('permission:'.P::SALES_VIEW);
    Route::apiResource('sales', SaleController::class)->only(['index', 'show', 'store', 'update', 'destroy'])
        ->middlewareFor(['index', 'show'], 'permission:'.P::SALES_VIEW)
        ->middlewareFor('store', 'permission:'.P::SALES_CREATE)
        ->middlewareFor('update', 'permission:'.P::SALES_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::SALES_DELETE);
    Route::post('sales/{sale}/reverse', [SaleController::class, 'reverse'])
        ->middleware('permission:'.P::SALES_REVERSE);

    Route::post('transactions/transfer', [TransactionController::class, 'transfer'])
        ->middleware('permission:'.P::LEDGER_CREATE);
    Route::patch('company-cost-selections', [CompanyCostSelectionController::class, 'toggle'])
        ->middleware('permission:'.P::PROFIT_EDIT);
    Route::put('company-cost-selections', [CompanyCostSelectionController::class, 'replace'])
        ->middleware('permission:'.P::PROFIT_EDIT);
    // `restore` sits above the apiResource so /transactions/{id}/restore is
    // not swallowed by the resource's own {transaction} binding.
    Route::post('transactions/{transaction}/restore', [TransactionController::class, 'restore'])
        ->middleware('permission:'.P::LEDGER_EDIT);
    Route::apiResource('transactions', TransactionController::class)->only(['index', 'store', 'update', 'destroy'])
        ->middlewareFor('index', 'permission:'.P::LEDGER_VIEW)
        ->middlewareFor('store', 'permission:'.P::LEDGER_CREATE)
        ->middlewareFor('update', 'permission:'.P::LEDGER_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::LEDGER_DELETE);

    // ------------------------------------------------- Bhuiyan Traders
    // A separate business sharing only users and sign-in. `company:traders`
    // scopes every company-scoped model to Traders' books (an Industry id is
    // a 404 here and vice versa), and TRADERS_* permissions — never Industry
    // ones — gate each route.
    Route::middleware('company:traders')->prefix('traders')->name('traders.')->group(function () {
        // Audit History — Bhuiyan Traders' own trail only. Read-only, Admin-only.
        Route::middleware('permission:'.P::TRADERS_AUDIT_VIEW)->prefix('audit-logs')->group(function () {
            Route::get('/', [AuditLogController::class, 'index']);
            Route::get('filters', [AuditLogController::class, 'filters']);
            Route::get('export', [AuditLogController::class, 'export']);
            Route::get('{auditLog}', [AuditLogController::class, 'show'])->whereNumber('auditLog');
        });

        // Traders' own user accounts (separate from Industry's): Settings → Users.
        Route::get('users', [UserController::class, 'index'])->middleware('permission:'.P::TRADERS_SETTINGS_VIEW);
        // Traders' Roles tab: shared roles (Traders permissions only) plus Traders-only roles.
        Route::get('roles', [RoleController::class, 'index'])->middleware('permission:'.P::TRADERS_SETTINGS_VIEW);
        Route::post('roles', [RoleController::class, 'store'])->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::put('roles/{role}', [RoleController::class, 'update'])->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::delete('roles/{role}', [RoleController::class, 'destroy'])->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::post('users', [UserController::class, 'store'])->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::put('users/{user}', [UserController::class, 'update'])->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::delete('users/{user}', [UserController::class, 'destroy'])->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::post('users/{user}/toggle-active', [UserController::class, 'toggleActive'])->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::post('users/{user}/reset-password', [UserController::class, 'resetPassword'])->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);

        // Money Receipts: credit the customer now, reach Cash & Bank only when posted.
        Route::get('money-receipts', [TraderMoneyReceiptController::class, 'index'])->middleware('permission:'.P::TRADERS_RECEIPTS_VIEW);
        Route::get('money-receipts/next-no', [TraderMoneyReceiptController::class, 'nextNo'])->middleware('permission:'.P::TRADERS_RECEIPTS_CREATE);
        Route::post('money-receipts', [TraderMoneyReceiptController::class, 'store'])->middleware('permission:'.P::TRADERS_RECEIPTS_CREATE);
        Route::put('money-receipts/{receipt}', [TraderMoneyReceiptController::class, 'update'])->middleware('permission:'.P::TRADERS_RECEIPTS_EDIT);
        Route::post('money-receipts/{receipt}/post', [TraderMoneyReceiptController::class, 'post'])->middleware('permission:'.P::TRADERS_RECEIPTS_EDIT);
        Route::post('money-receipts/{receipt}/cancel', [TraderMoneyReceiptController::class, 'cancel'])->middleware('permission:'.P::TRADERS_RECEIPTS_DELETE);
        Route::post('money-receipts/{receipt}/bounce', [TraderMoneyReceiptController::class, 'bounce'])->middleware('permission:'.P::TRADERS_RECEIPTS_DELETE);

        Route::get('bootstrap', [TradersController::class, 'bootstrap'])
            ->middleware('permission:'.P::TRADERS_DASHBOARD_VIEW);
        Route::get('ledger-data', [TradersLedgerController::class, 'index'])
            ->middleware('permission:'.P::TRADERS_LEDGER_VIEW);

        // Settings: company profile, units/pricing, PDF preferences.
        Route::get('settings', [TradersController::class, 'settings'])
            ->middleware('permission:'.P::TRADERS_DASHBOARD_VIEW);
        Route::put('settings', [TradersController::class, 'updateSettings'])
            ->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::get('company-profile', [CompanyProfileController::class, 'show'])
            ->middleware('permission:'.P::TRADERS_DASHBOARD_VIEW);
        Route::post('company-profile', [CompanyProfileController::class, 'update'])
            ->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);

        // Products: add, edit, delete (refused while an invoice line uses it).
        Route::apiResource('products', ProductController::class)->only(['index', 'store', 'update', 'destroy'])
            ->middlewareFor('index', 'permission:'.P::TRADERS_DASHBOARD_VIEW)
            ->middlewareFor(['store', 'update', 'destroy'], 'permission:'.P::TRADERS_SETTINGS_EDIT);

        Route::apiResource('categories', CategoryController::class)->except('show')
            ->middlewareFor('index', 'permission:'.P::TRADERS_DASHBOARD_VIEW)
            ->middlewareFor(['store', 'update', 'destroy'], 'permission:'.P::TRADERS_SETTINGS_EDIT);

        // Customers: added from the export form as well as from Settings.
        Route::apiResource('customers', CustomerController::class)->except('show')
            ->middlewareFor('index', 'permission:'.P::TRADERS_DASHBOARD_VIEW)
            ->middlewareFor('store', 'permission:'.P::TRADERS_EXPORT_CREATE.'|'.P::TRADERS_SETTINGS_EDIT)
            ->middlewareFor(['update', 'destroy'], 'permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::get('customers/{customer}/ledger', [CustomerController::class, 'ledger'])
            ->middleware('permission:'.P::TRADERS_EXPORT_VIEW);
        Route::post('customers/{customer}/payments', [CustomerController::class, 'payments'])
            ->middleware('permission:'.P::TRADERS_EXPORT_CREATE);
        Route::put('customers/{customer}/payments/{transaction}', [CustomerController::class, 'updatePayment'])
            ->middleware('permission:'.P::TRADERS_EXPORT_EDIT);
        Route::delete('customers/{customer}/payments/{transaction}', [CustomerController::class, 'destroyPayment'])
            ->middleware('permission:'.P::TRADERS_EXPORT_DELETE);

        // Import (boat loads) and Export (sales invoices).
        Route::apiResource('imports', TraderImportController::class)->except('show')
            ->middlewareFor('index', 'permission:'.P::TRADERS_IMPORT_VIEW)
            ->middlewareFor('store', 'permission:'.P::TRADERS_IMPORT_CREATE)
            ->middlewareFor('update', 'permission:'.P::TRADERS_IMPORT_EDIT)
            ->middlewareFor('destroy', 'permission:'.P::TRADERS_IMPORT_DELETE);
        // Stock: raw material and finished goods, and their opening balances.
        Route::get('stock', [TraderOpeningStockController::class, 'stock'])
            ->middleware('permission:'.P::TRADERS_DASHBOARD_VIEW);
        Route::put('opening-stocks', [TraderOpeningStockController::class, 'save'])
            ->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::get('opening-stocks/{openingStock}/removal-preview', [TraderOpeningStockController::class, 'removalPreview'])
            ->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);
        Route::delete('opening-stocks/{openingStock}', [TraderOpeningStockController::class, 'destroy'])
            ->middleware('permission:'.P::TRADERS_SETTINGS_EDIT);

        Route::get('exports/next-invoice-no', [TraderExportController::class, 'nextInvoiceNo'])
            ->middleware('permission:'.P::TRADERS_EXPORT_CREATE);
        Route::apiResource('exports', TraderExportController::class)->except('show')
            ->middlewareFor('index', 'permission:'.P::TRADERS_EXPORT_VIEW)
            ->middlewareFor('store', 'permission:'.P::TRADERS_EXPORT_CREATE)
            ->middlewareFor('update', 'permission:'.P::TRADERS_EXPORT_EDIT)
            ->middlewareFor('destroy', 'permission:'.P::TRADERS_EXPORT_DELETE);

        Route::apiResource('accounts', AccountController::class)->except('show')
            ->middlewareFor('index', 'permission:'.P::TRADERS_LEDGER_VIEW)
            ->middlewareFor(['store', 'update', 'destroy'], 'permission:'.P::TRADERS_SETTINGS_EDIT);

        Route::post('transactions/transfer', [TransactionController::class, 'transfer'])
            ->middleware('permission:'.P::TRADERS_LEDGER_CREATE);
        Route::post('transactions/{transaction}/restore', [TransactionController::class, 'restore'])
            ->middleware('permission:'.P::TRADERS_LEDGER_EDIT);
        Route::apiResource('transactions', TransactionController::class)->only(['index', 'store', 'update', 'destroy'])
            ->middlewareFor('index', 'permission:'.P::TRADERS_LEDGER_VIEW)
            ->middlewareFor('store', 'permission:'.P::TRADERS_LEDGER_CREATE)
            ->middlewareFor('update', 'permission:'.P::TRADERS_LEDGER_EDIT)
            ->middlewareFor('destroy', 'permission:'.P::TRADERS_LEDGER_DELETE);
    });

    Route::apiResource('ledger-closings', LedgerClosingController::class)->only(['index', 'store', 'destroy'])
        ->middlewareFor('index', 'permission:'.P::CLOSING_VIEW)
        ->middlewareFor(['store', 'destroy'], 'permission:'.P::CLOSING_CREATE);

    Route::middleware('permission:'.P::REPORTS_VIEW)->prefix('reports')->group(function () {
        Route::get('production', [ReportController::class, 'production']);
        Route::get('sales', [ReportController::class, 'sales']);
        Route::get('inventory', [ReportController::class, 'inventory']);
        Route::get('shipments', [ReportController::class, 'shipments']);
        Route::get('wastage', [ReportController::class, 'wastage']);
        Route::get('customer-due', [ReportController::class, 'customerDue']);
        Route::get('customer-ledger', [ReportController::class, 'customerLedger']);
        Route::get('payments', [ReportController::class, 'payments']);
        Route::get('product-wise', [ReportController::class, 'productWise']);
        Route::get('mesh-wise', [ReportController::class, 'meshWise']);
        Route::get('pnl', [ReportController::class, 'pnl']);
        Route::get('cash-ledger', [ReportController::class, 'cashLedger']);
        Route::get('bank-ledger', [ReportController::class, 'bankLedger']);
    });

    Route::get('dashboard/summary', [DashboardController::class, 'summary'])
        ->middleware('permission:'.P::DASHBOARD_VIEW);

    Route::middleware('permission:'.P::SETTINGS_EDIT)->prefix('backup')->group(function () {
        Route::get('export', [BackupController::class, 'export']);
        Route::post('reset', [BackupController::class, 'reset']);
        Route::post('clear-transactional', [BackupController::class, 'clearTransactional']);
    });

    // -------------------------------------------------------------- Users & Roles
    Route::apiResource('users', UserController::class)->except('show')
        ->middlewareFor('index', 'permission:'.P::USERS_VIEW)
        ->middlewareFor('store', 'permission:'.P::USERS_CREATE)
        ->middlewareFor('update', 'permission:'.P::USERS_EDIT)
        ->middlewareFor('destroy', 'permission:'.P::USERS_DELETE);
    Route::post('users/{user}/toggle-active', [UserController::class, 'toggleActive'])
        ->middleware('permission:'.P::USERS_EDIT);
    Route::post('users/{user}/reset-password', [UserController::class, 'resetPassword'])
        ->middleware('permission:'.P::USERS_EDIT);

    Route::apiResource('roles', RoleController::class)->except('show')
        ->middlewareFor('index', 'permission:'.P::ROLES_VIEW)
        ->middlewareFor(['store', 'update', 'destroy'], 'permission:'.P::ROLES_EDIT);
    Route::get('permissions', [PermissionController::class, 'index'])
        ->middleware('permission:'.P::ROLES_VIEW);

    // ------------------------------------------------------ Audit History
    //
    // Admin-only, and enforced here rather than anywhere in the frontend: a
    // Manager with a valid token calling any of these directly is refused by
    // the same Spatie middleware every other route uses, before the
    // controller is reached. AUDIT_VIEW is seeded to the Admin role alone
    // (see Permissions::AUDIT_VIEW and RoleSeeder).
    //
    // Reads only. There is no route — for any role — that creates, edits or
    // deletes an audit record.
    Route::middleware('permission:'.P::AUDIT_VIEW)->prefix('audit-logs')->group(function () {
        Route::get('/', [AuditLogController::class, 'index']);
        Route::get('filters', [AuditLogController::class, 'filters']);
        Route::get('export', [AuditLogController::class, 'export']);
        Route::get('{auditLog}', [AuditLogController::class, 'show'])->whereNumber('auditLog');
    });
});
