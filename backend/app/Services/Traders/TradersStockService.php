<?php

namespace App\Services\Traders;

use App\Models\Product;
use App\Models\TraderExportItem;
use App\Models\TraderImport;

/**
 * Bhuiyan Traders stock per product — the one source both the Import and
 * Export pages show.
 *
 * TON and Feet are counted separately and never converted: an import or an
 * export line counts only in the unit it was billed in (`unit`), using that
 * unit's entered quantity. The other unit's figure (often an estimate) is
 * ignored, so nothing is double-counted.
 *
 * Cancelled imports/exports are soft-deleted and so drop out automatically.
 * Imports recorded before products were tracked have no product; they are
 * reported once, as `unassigned`.
 */
class TradersStockService
{
    /** @return array{products: list<array<string, mixed>>, unassigned: array{ton: float, feet: float, count: int}} */
    public function summary(): array
    {
        $imported = TraderImport::query()
            ->selectRaw("product_id, unit, SUM(CASE WHEN unit = 'ton' THEN ton ELSE feet END) AS qty, COUNT(*) AS n")
            ->groupBy('product_id', 'unit')->get();

        // Only lines of exports that are not cancelled (the parent's soft delete).
        $exported = TraderExportItem::query()
            ->whereHas('export')
            ->selectRaw("product_id, unit, SUM(CASE WHEN unit = 'ton' THEN ton ELSE feet END) AS qty")
            ->groupBy('product_id', 'unit')->get();

        $sum = fn ($rows, $productId, string $unit) => round((float) $rows
            ->first(fn ($r) => $r->product_id == $productId && $r->unit === $unit)?->qty, 3);

        $products = Product::orderBy('id')->get()->map(function (Product $p) use ($imported, $exported, $sum) {
            $row = ['product_id' => $p->id, 'name' => $p->name, 'code' => $p->code];
            foreach (['ton', 'feet'] as $unit) {
                $in = $sum($imported, $p->id, $unit);
                $out = $sum($exported, $p->id, $unit);
                $row[$unit] = ['imported' => $in, 'exported' => $out, 'available' => round($in - $out, 3)];
            }

            return $row;
        })->values()->all();

        $unassigned = $imported->whereNull('product_id');

        return [
            'products' => $products,
            'unassigned' => [
                'ton' => round((float) $unassigned->where('unit', 'ton')->sum('qty'), 3),
                'feet' => round((float) $unassigned->where('unit', 'feet')->sum('qty'), 3),
                'count' => (int) $unassigned->sum('n'),
            ],
        ];
    }
}
