<?php

namespace App\Services;

use App\Models\Account;
use App\Models\Category;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\LedgerClosing;
use App\Models\MeshSize;
use App\Models\Product;
use App\Models\ProductionEntry;
use App\Models\RawMaterialImport;
use App\Models\Sale;
use App\Models\SaleItem;
use App\Models\TraderMoneyReceipt;
use App\Models\Transaction;
use App\Models\UnitOfMeasure;
use App\Models\WastageEntry;
use App\Support\Company;
use Database\Seeders\DemoDataSeeder;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;

/**
 * Ported from src/services/repository.ts (exportBackup/reset/clearTransactionalData).
 * Restricted to the authenticated admin — see routes/api.php.
 */
class BackupService
{
    /** Tables holding both businesses' rows, told apart by their `company` column. */
    private const SHARED_TABLES = ['customer_transactions', 'transactions'];

    /** Full JSON dump of every table, parity with the current "Download backup". */
    public function exportAll(): array
    {
        return [
            'exported_at' => now()->toIso8601String(),
            'data' => [
                'products' => Product::all(),
                'mesh_sizes' => MeshSize::all(),
                'units_of_measure' => UnitOfMeasure::all(),
                'customers' => Customer::all(),
                'accounts' => Account::all(),
                'categories' => Category::withTrashed()->get(),
                'raw_material_imports' => RawMaterialImport::all(),
                'wastage_entries' => WastageEntry::all(),
                'production_entries' => ProductionEntry::all(),
                'sales' => Sale::all(),
                'sale_items' => SaleItem::all(),
                // Voided rows included: a backup that silently dropped them
                // could not restore the ledger as it actually stands, and the
                // audit trail's VOID events would point at records the backup
                // does not contain.
                'customer_transactions' => CustomerTransaction::withTrashed()->get(),
                'transactions' => Transaction::withTrashed()->get(),
                // Industry's Money Receipts (company-scoped, like the rows above).
                'money_receipts' => TraderMoneyReceipt::all(),
                'ledger_closings' => LedgerClosing::with('balances')->get(),
                // Bhuiyan Traders' separate books. Account/Transaction are
                // company-scoped, so the two keys above hold Industry's rows
                // only; without these the export would silently drop Traders.
                'traders_accounts' => Account::ofCompany(Company::TRADERS)->get(),
                'traders_transactions' => Transaction::ofCompany(Company::TRADERS)->withTrashed()->get(),
            ],
        ];
    }

    /**
     * Wipes Bhuiyan Industry's transactional data, keeps master/config data —
     * mirrors clearTransactionalData(). Bhuiyan Traders' books are never
     * touched: the two tables both businesses share (customer_transactions,
     * transactions) are cleared for Industry's rows only; every other table
     * here belongs to Industry alone.
     */
    public function clearTransactionalData(): void
    {
        DB::transaction(function () {
            // Industry's Money Receipts go with the customer payments and
            // Cash & Bank rows they are tied to — never left pointing at nothing.
            TraderMoneyReceipt::ofCompany(Company::INDUSTRY)->delete();
            foreach ([
                'inventory_transactions', 'customer_transactions', 'sale_items', 'sales',
                'ledger_closing_balances', 'ledger_closings', 'transactions',
                'production_entries', 'wastage_entries', 'raw_material_imports',
            ] as $table) {
                $query = DB::table($table);
                if (in_array($table, self::SHARED_TABLES, true)) {
                    $query->where('company', Company::INDUSTRY);
                }
                $query->delete();
            }
        });
    }

    /** Wipes everything and re-seeds master data + the sample shipment/production/sales dataset. */
    public function resetToSeed(): void
    {
        Artisan::call('migrate:fresh', ['--seed' => true]);
        Artisan::call('db:seed', ['--class' => DemoDataSeeder::class]);
    }
}
