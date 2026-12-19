<?php

namespace App\Http\Controllers\Api;

use App\Exceptions\BusinessRuleException;
use App\Http\Controllers\Controller;
use App\Models\TraderExport;
use App\Services\Traders\TradersExportService;
use App\Support\CompanyRules;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/** Bhuiyan Traders export invoices — `company:traders` routes only (see routes/api.php). */
class TraderExportController extends Controller
{
    public function __construct(private TradersExportService $exports) {}

    public function index(Request $request)
    {
        $query = TraderExport::with(['items', 'customer', 'ledgerEntries'])->orderByDesc('date')->orderByDesc('id');
        if ($request->filled('from')) {
            $query->where('date', '>=', $request->string('from'));
        }
        if ($request->filled('to')) {
            $query->where('date', '<=', $request->string('to'));
        }
        if ($request->filled('customer_id')) {
            $query->where('customer_id', $request->integer('customer_id'));
        }
        if ($request->filled('search')) {
            $needle = '%'.$request->string('search').'%';
            $query->where(fn ($q) => $q->where('invoice_no', 'like', $needle)->orWhere('nv_no', 'like', $needle)->orWhere('truck_no', 'like', $needle));
        }
        foreach (['nv_no', 'truck_no'] as $key) {
            if ($request->filled($key)) {
                $query->where($key, 'like', '%'.$request->string($key).'%');
            }
        }
        if ($request->filled('product_id')) {
            $query->whereHas('items', fn ($q) => $q->where('product_id', $request->integer('product_id')));
        }

        return $query->get()->each->makeHidden('ledgerEntries');
    }

    public function nextInvoiceNo(Request $request)
    {
        return response()->json(['invoice_no' => $this->exports->nextInvoiceNo($request->input('date', now()->toDateString()))]);
    }

    public function store(Request $request)
    {
        try {
            return response()->json($this->hide($this->exports->create($this->validated($request))), 201);
        } catch (BusinessRuleException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }

    public function update(Request $request, TraderExport $export)
    {
        $data = $this->validated($request);
        try {
            return response()->json($this->hide($this->exports->update($export, $data, $data['reason'] ?? null)));
        } catch (BusinessRuleException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }

    public function destroy(Request $request, TraderExport $export)
    {
        $reason = $request->validate(['reason' => ['nullable', 'string', 'max:255']])['reason'] ?? null;
        $this->exports->void($export, $reason);

        return response()->json(null, 204);
    }

    private function hide(TraderExport $export): TraderExport
    {
        return $export->makeHidden('ledgerEntries');
    }

    private function validated(Request $request): array
    {
        return $request->validate([
            'date' => ['required', 'date', 'before_or_equal:today'],
            'customer_id' => ['required', CompanyRules::exists('customers')],
            'nv_no' => ['nullable', 'string', 'max:60'],
            'truck_no' => ['nullable', 'string', 'max:40'],
            // Optional; recorded beside the sale, never added to its total or posted.
            'transport_cost' => ['nullable', 'numeric', 'min:0', 'max:999999999'],
            'notes' => ['nullable', 'string', 'max:1000'],
            'paid_amount' => ['nullable', 'numeric', 'min:0'],
            // An account is needed exactly when something was paid now.
            'paid_account_id' => [Rule::requiredIf(fn () => (float) $request->input('paid_amount', 0) > 0), 'nullable', CompanyRules::account()],
            'reason' => ['nullable', 'string', 'max:255'],
            // Only used when the export takes more than the available stock:
            // an authorized user (TRADERS_STOCK_OVERRIDE) saves it anyway, with a reason.
            'stock_override' => ['boolean'],
            'stock_override_reason' => ['nullable', 'string', 'max:500', 'required_if_accepted:stock_override'],
            'items' => ['required', 'array', 'min:1', 'max:50'],
            'items.*.product_id' => ['required', CompanyRules::exists('products')],
            'items.*.unit' => ['required', 'in:ton,feet'],
            'items.*.ton' => ['nullable', 'numeric', 'gt:0', 'max:99999999', 'required_if:items.*.unit,ton'],
            'items.*.feet' => ['nullable', 'numeric', 'gt:0', 'max:99999999', 'required_if:items.*.unit,feet'],
            'items.*.other_is_estimate' => ['boolean'],
            'items.*.rate' => ['required', 'numeric', 'min:0', 'max:999999999'],
        ]);
    }
}
