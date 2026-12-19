<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Account;
use App\Models\Category;
use App\Models\CompanyProfile;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\Product;
use App\Models\TraderExport;
use App\Models\TraderImport;
use App\Models\TraderMoneyReceipt;
use App\Models\TraderRawMaterial;
use App\Models\Transaction;
use App\Services\AuditLogger;
use App\Services\Traders\TradersSettings;
use App\Services\Traders\TradersStockService;
use App\Support\AuditEntity;
use Illuminate\Http\Request;

/**
 * Bhuiyan Traders' bootstrap and settings.
 *
 * Only reachable through the `company:traders` route group, so every model
 * below (all company-scoped) returns Traders' rows and nothing of Bhuiyan
 * Industry's. Shaped like /app-data so the frontend reuses the same mappers.
 */
class TradersController extends Controller
{
    public function __construct(
        private TradersSettings $settings,
        private AuditLogger $audit,
        private TradersStockService $stock,
    ) {}

    public function bootstrap()
    {
        return response()->json([
            'profile' => CompanyProfile::current(),
            'settings' => $this->settings->all(),
            'accounts' => Account::orderBy('name')->get(),
            'categories' => Category::orderBy('name')->get(),
            'transactions' => Transaction::orderByDesc('date')->orderByDesc('id')->get(),
            'products' => Product::orderBy('name')->get(),
            'customers' => Customer::orderBy('name')->get(),
            'customerTransactions' => CustomerTransaction::orderByDesc('date')->orderByDesc('id')->get(),
            'imports' => TraderImport::with('payment')->orderByDesc('date')->orderByDesc('id')->get(),
            'exports' => TraderExport::with(['items', 'customer', 'ledgerEntries'])->orderByDesc('date')->orderByDesc('id')
                ->get()->each->makeHidden('ledgerEntries'),
            'moneyReceipts' => TraderMoneyReceipt::orderByDesc('date')->orderByDesc('id')->get(),
            'rawMaterials' => TraderRawMaterial::orderBy('id')->get(),
            'stock' => $this->stock->summary(),
        ]);
    }

    public function settings()
    {
        return response()->json($this->settings->all());
    }

    public function updateSettings(Request $request)
    {
        $data = $request->validate([
            // Approximate — used only to estimate the other unit on forms.
            'feet_per_ton' => ['required', 'numeric', 'gt:0', 'max:100000'],
            'invoice_prefix' => ['required', 'string', 'max:10', 'regex:/^[A-Z0-9]+$/'],
            'default_unit' => ['required', 'in:ton,feet'],
            'pdf_footer_note' => ['nullable', 'string', 'max:200'],
        ], [
            'invoice_prefix.regex' => 'Use capital letters and digits only, e.g. TRD.',
        ]);

        $before = $this->settings->all();
        $after = $this->settings->update($data);

        $this->audit->recordUpdate(AuditEntity::COMPANY_PROFILE, 'traders-settings', $before, $after, [
            'record' => 'Traders settings',
            'module' => 'Bhuiyan Traders — Settings',
        ]);

        return response()->json($after);
    }
}
