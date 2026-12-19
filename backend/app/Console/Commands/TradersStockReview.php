<?php

namespace App\Console\Commands;

use App\Models\Product;
use App\Models\TraderExport;
use App\Models\TraderImport;
use App\Services\Traders\TradersStockService;
use App\Support\Company;
use App\Support\CompanyContext;
use Illuminate\Console\Command;

/**
 * Read-only review of Bhuiyan Traders' stock records, for deciding which
 * legacy imports are test data and which are genuine before anything is
 * reclassified. Writes nothing.
 *
 * For every legacy import it shows what it is counted as today and what
 * reclassifying it as a raw material import would change: the amount would
 * leave its finished product's stock (or the unassigned list) and be added
 * to raw material stock instead.
 */
class TradersStockReview extends Command
{
    protected $signature = 'traders:stock-review';

    protected $description = 'Bhuiyan Traders: list imports/exports and the stock impact of reclassifying legacy imports (read-only)';

    public function handle(CompanyContext $context, TradersStockService $stock): int
    {
        return $context->run(Company::TRADERS, function () use ($stock) {
            $imports = TraderImport::with('rawMaterial')->orderBy('date')->orderBy('id')->get();
            $products = Product::pluck('name', 'id');

            $this->info('Imports');
            $this->table(
                ['Ref.', 'Date', 'Boat', 'Billed', 'Qty (billed)', 'Counted as today', 'If reclassified to raw'],
                $imports->map(function (TraderImport $i) use ($products) {
                    $qty = rtrim(rtrim(number_format((float) $i->{$i->unit}, 3, '.', ','), '0'), '.').' '.($i->unit === 'ton' ? 'TON' : 'Feet');
                    if (! $i->isLegacy()) {
                        $now = 'Raw: '.($i->rawMaterial?->name ?? '?');
                        $then = '— (already raw)';
                    } elseif ($i->product_id) {
                        $now = 'Legacy → finished: '.($products[$i->product_id] ?? '#'.$i->product_id);
                        $then = "−{$qty} from that product, +{$qty} raw";
                    } else {
                        $now = 'Legacy, unassigned (no stock)';
                        $then = "+{$qty} raw";
                    }

                    return [$i->reference_no, $i->date->toDateString(), $i->boat_name, $i->unit, $qty, $now, $then];
                })->all(),
            );

            $this->info('Exports (live)');
            $this->table(
                ['Invoice', 'Date', 'Customer', 'Lines', 'Override'],
                TraderExport::with(['items.product', 'customer'])->orderBy('date')->orderBy('id')->get()->map(fn (TraderExport $e) => [
                    $e->invoice_no,
                    $e->date->toDateString(),
                    $e->customer?->name,
                    $e->items->map(fn ($l) => ($l->product?->name ?? '?').' '.rtrim(rtrim(number_format((float) $l->{$l->unit}, 3, '.', ','), '0'), '.').' '.$l->unit)->implode('; '),
                    $e->stock_override_reason ? 'yes' : '',
                ])->all(),
            );
            $cancelled = TraderExport::onlyTrashed()->count();
            $this->line("Cancelled exports (not counted): {$cancelled}");

            $summary = $stock->summary();
            $this->info('Finished goods stock (current)');
            $this->table(
                ['Product', 'TON', 'Feet', 'Legacy imports', 'Export lines'],
                collect($summary['finished'])->map(fn ($p) => [$p['name'], $p['ton']['current'], $p['feet']['current'], $p['legacy_imports'], $p['export_lines']])->all(),
            );
            $this->info('Raw material stock (current)');
            $this->table(
                ['Raw material', 'TON', 'Feet', 'Imports'],
                collect($summary['raw_materials'])->map(fn ($r) => [$r['name'], $r['ton']['current'], $r['feet']['current'], $r['imports']])->all(),
            );
            $u = $summary['unassigned'];
            $this->line("Unassigned legacy imports: {$u['count']} ({$u['ton']} TON, {$u['feet']} Feet) — counted in no stock.");
            $this->comment('Read-only: nothing was changed.');

            return self::SUCCESS;
        });
    }
}
