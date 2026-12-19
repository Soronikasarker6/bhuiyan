<?php

namespace App\Services\Traders;

use App\Models\Product;
use App\Models\TraderExport;
use App\Models\TraderImport;
use App\Models\TraderOpeningStock;
use App\Models\TraderRawMaterial;

/**
 * Bhuiyan Traders stock: the single source every page and the export stock
 * check read. Raw Material Stock and Finished Goods Stock are separate and
 * never feed each other here.
 *
 *   Raw material  = Opening + Raw imports − (production consumption, raw
 *                   sales, wastage: not yet recorded, so 0)
 *   Finished good = Opening + Legacy imports + (production: not yet recorded,
 *                   so 0) − Exports
 *
 * Units. TON and Feet are separate stocks, never converted (no Feet-per-TON
 * factor is used here). A record counts in a unit only with an *actual*
 * quantity in that unit: the billed quantity, or a measurement the user typed
 * for the other unit. A value estimated from the factor is never counted.
 * Each unit reports how many records had no actual value in it
 * (`incomplete`), so a total that leaves records out says so.
 *
 * Opening stock is the balance at the start of its count date (`as_of`):
 * movements dated on or after it are added; earlier ones are already in the
 * count and are not added again. Without an opening, every movement counts.
 *
 * Legacy imports — recorded before raw stock existed, so they carry a
 * finished product (or nothing) instead of a raw material — are counted
 * exactly as before: into their product, in their billed unit only. Those
 * without a product are listed apart (`unassigned`). Reclassifying them needs
 * a separate approval; see `php artisan traders:stock-review`.
 *
 * Cancelled imports/exports are soft-deleted and drop out automatically.
 */
class TradersStockService
{
    /** Raw stock outflows that have no workflow yet — shown as "Not yet recorded". */
    public const RAW_NOT_RECORDED = ['production_consumption', 'raw_sales', 'wastage'];

    /** Finished stock inflow with no workflow yet. */
    public const FINISHED_NOT_RECORDED = ['production'];

    private const UNITS = ['ton', 'feet'];

    /**
     * Pass `$withoutOpeningId` to see the stock as it would be without that
     * opening (its earlier records counting again) — nothing is changed.
     *
     * @return array{
     *     raw_materials: list<array<string, mixed>>,
     *     finished: list<array<string, mixed>>,
     *     unassigned: array{ton: float, feet: float, count: int, references: list<string|null>},
     *     not_recorded: array{raw: list<string>, finished: list<string>},
     * }
     */
    public function summary(?int $withoutOpeningId = null): array
    {
        // `$withoutOpeningId`: the stock as it would be with that opening removed (removal preview).
        $openings = TraderOpeningStock::query()->when($withoutOpeningId, fn ($q) => $q->whereKeyNot($withoutOpeningId))->get();
        $imports = TraderImport::query()->orderBy('date')->orderBy('id')->get();

        return [
            'raw_materials' => $this->raw($imports, $openings),
            'finished' => $this->finished(Product::orderBy('id')->get(), $imports, $openings),
            'unassigned' => $this->unassigned($imports),
            'not_recorded' => ['raw' => self::RAW_NOT_RECORDED, 'finished' => self::FINISHED_NOT_RECORDED],
        ];
    }

    /**
     * Current finished goods stock of the given products, optionally leaving
     * one export out (the invoice being corrected), for the export stock check.
     *
     * @param  list<int>  $productIds
     * @return array<int, array{ton: float, feet: float, as_of: string|null}>
     */
    public function finishedAvailable(array $productIds, ?int $excludeExportId = null): array
    {
        $products = Product::whereIn('id', $productIds)->orderBy('id')->get();
        $imports = TraderImport::whereIn('product_id', $productIds)->whereNull('raw_material_id')->get();
        $openings = TraderOpeningStock::whereIn('product_id', $productIds)->get();

        $out = [];
        foreach ($this->finished($products, $imports, $openings, $excludeExportId) as $row) {
            $out[$row['product_id']] = ['ton' => $row['ton']['current'], 'feet' => $row['feet']['current'], 'as_of' => $row['opening']['as_of'] ?? null];
        }

        return $out;
    }

    /**
     * The actual quantity a record holds in `$unit`, or null when it has none:
     * the billed quantity, or a typed measurement of the other unit — never a
     * value estimated from the Feet-per-TON factor.
     */
    public static function actual(object $record, string $unit): ?float
    {
        $value = $record->{$unit};
        if ($value === null || $record->{$unit.'_estimated'}) {
            return null;
        }

        return (float) $value;
    }

    /** Legacy imports count exactly as before: in their billed unit only. */
    private static function legacyActual(TraderImport $import, string $unit): ?float
    {
        return $import->unit === $unit && $import->{$unit} !== null ? (float) $import->{$unit} : null;
    }

    /** Whether a movement dated `$date` adds to stock counted from `$opening` (none = always). */
    public static function counts(?TraderOpeningStock $opening, string $date): bool
    {
        return $opening === null || $date >= $opening->as_of->toDateString();
    }

    private function raw($imports, $openings): array
    {
        return TraderRawMaterial::orderBy('id')->get()->map(function (TraderRawMaterial $material) use ($imports, $openings) {
            $opening = $openings->firstWhere('raw_material_id', $material->id);
            $row = [
                'raw_material_id' => $material->id,
                'code' => $material->code,
                'name' => $material->name,
                'active' => $material->active,
                'opening' => $this->openingPayload($opening),
                'imports' => 0,
                'before_opening' => 0,
                'incomplete' => ['ton' => 0, 'feet' => 0],
            ];
            $in = ['ton' => 0.0, 'feet' => 0.0];

            foreach ($imports->where('raw_material_id', $material->id) as $import) {
                if (! self::counts($opening, $import->date->toDateString())) {
                    $row['before_opening']++;

                    continue;
                }
                $row['imports']++;
                foreach (self::UNITS as $unit) {
                    $qty = self::actual($import, $unit);
                    $qty === null ? $row['incomplete'][$unit]++ : $in[$unit] += $qty;
                }
            }

            foreach (self::UNITS as $unit) {
                $openingQty = $opening?->{$unit};
                $row[$unit] = [
                    'opening' => $openingQty === null ? null : round((float) $openingQty, 3),
                    'imported' => round($in[$unit], 3),
                    // No workflow yet: null = "Not yet recorded", nothing is deducted.
                    'production_consumption' => null,
                    'raw_sales' => null,
                    'wastage' => null,
                    'current' => round((float) $openingQty + $in[$unit], 3),
                ];
            }

            return $row;
        })->values()->all();
    }

    private function finished($products, $imports, $openings, ?int $excludeExportId = null): array
    {
        $productIds = $products->pluck('id')->all();
        $lines = TraderExport::query()
            ->with(['items' => fn ($q) => $q->whereIn('product_id', $productIds)])
            ->when($excludeExportId, fn ($q) => $q->whereKeyNot($excludeExportId))
            ->get()
            ->flatMap(fn (TraderExport $e) => $e->items->map(fn ($item) => [$e->date->toDateString(), $item]));

        return $products->map(function (Product $product) use ($imports, $openings, $lines) {
            $opening = $openings->firstWhere('product_id', $product->id);
            $row = [
                'product_id' => $product->id,
                'code' => $product->code,
                'name' => $product->name,
                'active' => (bool) $product->active,
                'opening' => $this->openingPayload($opening),
                'legacy_imports' => 0,
                'export_lines' => 0,
                'before_opening' => ['legacy_imports' => 0, 'export_lines' => 0],
                'incomplete' => ['ton' => 0, 'feet' => 0],
            ];
            $in = ['ton' => 0.0, 'feet' => 0.0];
            $out = ['ton' => 0.0, 'feet' => 0.0];

            // Legacy — Pending Classification: imports recorded against this product before raw stock existed.
            foreach ($imports->where('product_id', $product->id)->whereNull('raw_material_id') as $import) {
                if (! self::counts($opening, $import->date->toDateString())) {
                    $row['before_opening']['legacy_imports']++;

                    continue;
                }
                $row['legacy_imports']++;
                foreach (self::UNITS as $unit) {
                    $qty = self::legacyActual($import, $unit);
                    $qty === null ? $row['incomplete'][$unit]++ : $in[$unit] += $qty;
                }
            }

            foreach ($lines as [$date, $item]) {
                if ($item->product_id != $product->id) {
                    continue;
                }
                if (! self::counts($opening, $date)) {
                    $row['before_opening']['export_lines']++;

                    continue;
                }
                $row['export_lines']++;
                foreach (self::UNITS as $unit) {
                    $qty = self::actual($item, $unit);
                    $qty === null ? $row['incomplete'][$unit]++ : $out[$unit] += $qty;
                }
            }

            foreach (self::UNITS as $unit) {
                $openingQty = $opening?->{$unit};
                $row[$unit] = [
                    'opening' => $openingQty === null ? null : round((float) $openingQty, 3),
                    'legacy_imported' => round($in[$unit], 3),
                    // No workflow yet: null = "Not yet recorded", nothing is added.
                    'produced' => null,
                    'exported' => round($out[$unit], 3),
                    'current' => round((float) $openingQty + $in[$unit] - $out[$unit], 3),
                ];
            }

            return $row;
        })->values()->all();
    }

    /** Legacy imports with neither a product nor a raw material — listed apart, counted in no stock. */
    private function unassigned($imports): array
    {
        $rows = $imports->whereNull('product_id')->whereNull('raw_material_id');

        return [
            'ton' => round((float) $rows->sum(fn ($i) => self::legacyActual($i, 'ton') ?? 0), 3),
            'feet' => round((float) $rows->sum(fn ($i) => self::legacyActual($i, 'feet') ?? 0), 3),
            'count' => $rows->count(),
            'references' => $rows->pluck('reference_no')->values()->all(),
        ];
    }

    private function openingPayload(?TraderOpeningStock $opening): ?array
    {
        return $opening ? [
            'id' => $opening->id,
            'as_of' => $opening->as_of->toDateString(),
            'ton' => $opening->ton,
            'feet' => $opening->feet,
            'remarks' => $opening->remarks,
            // When it was keyed in — shown beside the count date, so a count date
            // that is really the data-entry date stands out.
            'created_at' => $opening->created_at?->toISOString(),
            'updated_at' => $opening->updated_at?->toISOString(),
        ] : null;
    }
}
