<?php

namespace App\Http\Controllers\Api;

use App\Exceptions\BusinessRuleException;
use App\Http\Controllers\Controller;
use App\Models\TraderImport;
use App\Services\Traders\TradersImportService;
use App\Support\CompanyRules;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/** Bhuiyan Traders imports — `company:traders` routes only (see routes/api.php). */
class TraderImportController extends Controller
{
    public function __construct(private TradersImportService $imports) {}

    public function index(Request $request)
    {
        $query = TraderImport::with('payment')->orderByDesc('date')->orderByDesc('id');
        if ($request->filled('from')) {
            $query->where('date', '>=', $request->string('from'));
        }
        if ($request->filled('to')) {
            $query->where('date', '<=', $request->string('to'));
        }
        if ($request->filled('search')) {
            $needle = '%'.$request->string('search').'%';
            $query->where(fn ($q) => $q->where('boat_name', 'like', $needle)->orWhere('reference_no', 'like', $needle)
                ->orWhere('nv_no', 'like', $needle)->orWhere('truck_no', 'like', $needle));
        }
        foreach (['nv_no', 'truck_no'] as $key) {
            if ($request->filled($key)) {
                $query->where($key, 'like', '%'.$request->string($key).'%');
            }
        }

        return $query->get();
    }

    public function store(Request $request)
    {
        try {
            return response()->json($this->imports->create($this->validated($request, null)), 201);
        } catch (BusinessRuleException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }

    public function update(Request $request, TraderImport $import)
    {
        $data = $this->validated($request, $import);
        try {
            return response()->json($this->imports->update($import, $data, $data['reason'] ?? null));
        } catch (BusinessRuleException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }

    public function destroy(Request $request, TraderImport $import)
    {
        $reason = $request->validate(['reason' => ['nullable', 'string', 'max:255']])['reason'] ?? null;
        $this->imports->void($import, $reason);

        return response()->json(null, 204);
    }

    /**
     * Imports bring in raw material: a new import names its raw material and
     * never a finished product. A legacy import (recorded before raw stock
     * existed) keeps its product — or none — as it is: moving it to raw stock
     * or to another product is a reclassification that needs separate
     * approval, so neither can be sent here.
     */
    private function validated(Request $request, ?TraderImport $import): array
    {
        $legacy = $import?->isLegacy() ?? false;

        return $request->validate([
            'date' => ['required', 'date', 'before_or_equal:today'],
            'boat_name' => ['required', 'string', 'max:120'],
            'raw_material_id' => $legacy ? ['prohibited'] : ['required', CompanyRules::exists('trader_raw_materials')],
            'product_id' => ['prohibited'],
            'nv_no' => ['nullable', 'string', 'max:60'],
            'truck_no' => ['nullable', 'string', 'max:40'],
            'unit' => ['required', 'in:ton,feet'],
            // The billed unit's quantity and price are required; the other
            // unit is optional (an actual measurement, or left to estimate).
            'ton' => ['nullable', 'numeric', 'gt:0', 'max:99999999', 'required_if:unit,ton'],
            'feet' => ['nullable', 'numeric', 'gt:0', 'max:99999999', 'required_if:unit,feet'],
            'other_is_estimate' => ['boolean'],
            'price_per_ton' => ['nullable', 'numeric', 'min:0', 'max:999999999', 'required_if:unit,ton'],
            'price_per_feet' => ['nullable', 'numeric', 'min:0', 'max:999999999', 'required_if:unit,feet'],
            'paid_amount' => ['nullable', 'numeric', 'min:0'],
            // An account is needed exactly when something was paid now.
            'paid_account_id' => [Rule::requiredIf(fn () => (float) $request->input('paid_amount', 0) > 0), 'nullable', CompanyRules::account()],
            'notes' => ['nullable', 'string', 'max:1000'],
            'reason' => ['nullable', 'string', 'max:255'],
        ], [
            'raw_material_id.prohibited' => 'This import was recorded before raw material stock and is pending classification; its stock item cannot be changed here.',
            'product_id.prohibited' => 'Imports bring in raw material, not finished products — choose the raw material.',
        ]);
    }
}
