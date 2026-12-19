<?php

namespace App\Http\Controllers\Api;

use App\Exceptions\BusinessRuleException;
use App\Http\Controllers\Controller;
use App\Models\TraderOpeningStock;
use App\Services\Traders\TradersOpeningStockService;
use App\Services\Traders\TradersStockService;
use App\Support\CompanyRules;
use Illuminate\Http\Request;

/** Bhuiyan Traders stock and opening stock — `company:traders` routes only (see routes/api.php). */
class TraderOpeningStockController extends Controller
{
    public function __construct(
        private TradersOpeningStockService $openings,
        private TradersStockService $stock,
    ) {}

    /** Raw Material Stock and Finished Goods Stock, as the dashboard shows them. */
    public function stock()
    {
        return response()->json($this->stock->summary());
    }

    /** Sets or corrects one item's opening stock (one per raw material / product). */
    public function save(Request $request)
    {
        $data = $request->validate([
            'raw_material_id' => ['nullable', 'required_without:product_id', 'prohibits:product_id', CompanyRules::exists('trader_raw_materials')],
            'product_id' => ['nullable', 'required_without:raw_material_id', CompanyRules::exists('products')],
            'as_of' => ['required', 'date', 'before_or_equal:today'],
            // TON and Feet are independent; blank = not counted in that unit.
            'ton' => ['nullable', 'numeric', 'min:0', 'max:999999999', 'required_without:feet'],
            'feet' => ['nullable', 'numeric', 'min:0', 'max:999999999', 'required_without:ton'],
            'remarks' => ['nullable', 'string', 'max:500'],
            'reason' => ['nullable', 'string', 'max:255'],
        ], [
            'ton.required_without' => 'Enter the opening quantity in TON, Feet or both.',
            'feet.required_without' => 'Enter the opening quantity in TON, Feet or both.',
        ]);

        try {
            $opening = $this->openings->save($data);
        } catch (BusinessRuleException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }

        return response()->json(['opening' => $opening, 'stock' => $this->stock->summary()]);
    }

    /** What removing this opening would change — read-only, shown before the user confirms. */
    public function removalPreview(TraderOpeningStock $openingStock)
    {
        return response()->json($this->openings->removalPreview($openingStock));
    }

    /** Removal needs a reason (never accidental) and is audited with everything it removed. */
    public function destroy(Request $request, TraderOpeningStock $openingStock)
    {
        $reason = $request->validate(['reason' => ['required', 'string', 'max:255']], [
            'reason.required' => 'Give a reason for removing the opening stock.',
        ])['reason'];
        try {
            $this->openings->remove($openingStock, $reason);
        } catch (BusinessRuleException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }

        return response()->json(null, 204);
    }
}
