<?php

namespace App\Services\Traders;

use App\Exceptions\BusinessRuleException;
use App\Exceptions\StockShortageException;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\Product;
use App\Models\TraderExport;
use App\Models\TraderExportItem;
use App\Services\AuditLogger;
use App\Services\CustomerLedgerService;
use App\Support\AuditAction;
use App\Support\AuditEntity;
use App\Support\Permissions;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Facades\DB;

/**
 * Bhuiyan Traders export (sales) invoices.
 *
 * Each line is billed in ONE unit — TON or Feet — and its total is quantity
 * in that unit × that unit's rate; the other unit is only an estimate unless
 * the user entered an actual measurement (TonFeet). The invoice total is the
 * sum of its lines.
 *
 * Accounting mirrors an Industry sale, in Traders' books:
 *   - the invoice debits the customer's receivables ledger (type `sale`);
 *   - an optional "paid now" is a customer payment (CustomerLedgerService),
 *     which also writes the Traders Cash In; later payments reduce the due.
 * Both ledger rows carry trader_export_id; the paid amount is read from the
 * payment row, never stored twice.
 *
 * Transport cost is optional and only recorded with the invoice: it is not
 * added to the line amounts or the total, not debited to the customer and not
 * posted to Cash & Bank (a transport payment is entered there as its own Cash
 * Out, so counting it here as well would count it twice).
 *
 * Stock. An export takes finished goods only — each line from its own
 * product, TON and Feet separately (TradersStockService). Before saving, the
 * products involved are locked and their stock checked; a line that would
 * take more than is available is refused with the shortages (422) unless a
 * user holding TRADERS_STOCK_OVERRIDE overrides it with a reason, which is
 * stored on the invoice and audited. Cancelling or correcting an export
 * gives its quantities back, because stock is always recalculated from the
 * live records.
 */
class TradersExportService
{
    public function __construct(
        private TradersSettings $settings,
        private CustomerLedgerService $customerLedger,
        private AuditLogger $audit,
        private TradersStockService $stock,
    ) {}

    public function create(array $payload): TraderExport
    {
        return DB::transaction(function () use ($payload) {
            $override = $this->checkStock(null, $payload);
            $export = TraderExport::create([
                'invoice_no' => $this->nextInvoiceNo($payload['date']),
                'date' => $payload['date'],
                'customer_id' => $payload['customer_id'],
                'total' => 0,
                'notes' => $payload['notes'] ?? null,
            ] + TradersImportService::references($payload) + self::transportCost($payload));
            $this->writeItems($export, $payload['items'], null);
            $this->writeLedger($export, $payload);

            $export = $this->fresh($export);
            $this->audit->record(AuditEntity::TRADER_EXPORT, $export->id, AuditAction::CREATE, [
                'record' => $export->invoice_no,
                'after' => $this->snapshot($export),
                'summary' => sprintf('Recorded export %s to %s · %s', $export->invoice_no, $export->customer->name, $this->money($export->total)),
            ]);

            return $this->recordOverride($export, $override);
        });
    }

    public function update(TraderExport $export, array $payload, ?string $reason = null): TraderExport
    {
        return DB::transaction(function () use ($export, $payload, $reason) {
            $export = $this->fresh($export);
            $before = $this->snapshot($export);
            $override = $this->checkStock($export, $payload);
            // Lines keep the factor they were recorded with — changing
            // Settings later never rewrites an invoice.
            $factor = $export->items()->value('feet_per_ton');
            $export->update(['date' => $payload['date'], 'customer_id' => $payload['customer_id'], 'notes' => $payload['notes'] ?? null] + TradersImportService::references($payload) + self::transportCost($payload));
            $export->items()->delete();
            $this->writeItems($export, $payload['items'], $factor !== null ? (float) $factor : null);
            $this->writeLedger($export->fresh(), $payload, $reason);

            $export = $this->fresh($export);
            $this->audit->recordUpdate(AuditEntity::TRADER_EXPORT, $export->id, $before, $this->snapshot($export), [
                'record' => $export->invoice_no,
                'reason' => $reason,
            ]);

            return $this->recordOverride($export, $override);
        });
    }

    /** Cancelled, not erased: the invoice, its due and its payment are voided and kept in history. */
    public function void(TraderExport $export, ?string $reason = null): void
    {
        DB::transaction(function () use ($export, $reason) {
            $export = $this->fresh($export);
            $before = $this->snapshot($export);

            if ($payment = $export->payment()) {
                $this->customerLedger->voidPayment($payment, $reason ?? "Export {$export->invoice_no} cancelled");
            }
            if ($sale = $export->saleEntry()) {
                $sale->forceFill(['voided_by_user_id' => auth()->id(), 'void_reason' => $reason])->save();
                $sale->delete();
            }
            $export->forceFill(['voided_by_user_id' => auth()->id(), 'void_reason' => $reason])->save();
            $export->delete();

            $this->audit->record(AuditEntity::TRADER_EXPORT, $export->id, AuditAction::VOID, [
                'record' => $export->invoice_no,
                'before' => $before,
                'reason' => $reason,
                'summary' => sprintf('Cancelled export %s · %s', $export->invoice_no, $this->money($export->total)),
            ]);
        });
    }

    /**
     * Locks the products involved and checks the finished goods stock the
     * export would take. Returns the override to record, or null when the
     * stock suffices.
     *
     * On a correction, the invoice's own current lines are left out of the
     * available stock, and only a line that now takes *more* than before can
     * be short — so correcting the customer or a price on an invoice that was
     * already overridden does not ask again.
     *
     * @return array{shortages: list<array<string, mixed>>, reason: string}|null
     *
     * @throws StockShortageException|AuthorizationException
     */
    private function checkStock(?TraderExport $existing, array $payload): ?array
    {
        $previousItems = $existing ? $existing->items->map(fn (TraderExportItem $i) => [
            'product_id' => $i->product_id,
            'unit' => $i->unit,
            'ton' => TradersStockService::actual($i, 'ton'),
            'feet' => TradersStockService::actual($i, 'feet'),
            'other_is_estimate' => false,
        ])->all() : [];

        $ids = collect($payload['items'])->pluck('product_id')->merge(collect($previousItems)->pluck('product_id'))
            ->map(fn ($id) => (int) $id)->unique()->sort()->values()->all();
        // Serializes competing exports (and opening-stock edits) of the same products.
        $products = Product::whereIn('id', $ids)->orderBy('id')->lockForUpdate()->get()->keyBy('id');
        $available = $this->stock->finishedAvailable($ids, $existing?->id);

        $requested = $this->draw($payload['items'], $payload['date'], $available);
        $previous = $existing ? $this->draw($previousItems, $existing->date->toDateString(), $available) : [];

        $shortages = [];
        foreach ($requested as $productId => $units) {
            foreach ($units as $unit => $qty) {
                $have = (float) ($available[$productId][$unit] ?? 0);
                if ($qty > ($previous[$productId][$unit] ?? 0) + 0.0005 && $have - $qty < -0.0005) {
                    $shortages[] = [
                        'product_id' => $productId,
                        'product' => $products[$productId]?->name ?? "#{$productId}",
                        'unit' => $unit,
                        'available' => round($have, 3),
                        'requested' => round($qty, 3),
                        'deficit' => round($qty - $have, 3),
                    ];
                }
            }
        }
        if ($shortages === []) {
            return null;
        }
        if (empty($payload['stock_override'])) {
            throw new StockShortageException($shortages);
        }
        if (! auth()->user()?->can(Permissions::TRADERS_STOCK_OVERRIDE)) {
            throw new AuthorizationException('You are not allowed to override a stock shortage. Ask a user with the stock override permission.');
        }
        $reason = trim((string) ($payload['stock_override_reason'] ?? ''));
        if ($reason === '') {
            throw new BusinessRuleException('Give a reason for overriding the stock shortage.');
        }

        return ['shortages' => $shortages, 'reason' => $reason];
    }

    /**
     * What lines take from stock, per product and unit: actual quantities
     * only (the billed one, or a typed measurement of the other unit), and
     * only for lines dated on or after the product's opening count date.
     *
     * @param  array<int, array{ton: float, feet: float, as_of: string|null}>  $available
     * @return array<int, array<string, float>>
     */
    private function draw(array $items, string $date, array $available): array
    {
        $out = [];
        foreach ($items as $item) {
            $productId = (int) $item['product_id'];
            $asOf = $available[$productId]['as_of'] ?? null;
            if ($asOf !== null && $date < $asOf) {
                continue;
            }
            foreach (['ton', 'feet'] as $unit) {
                $isBilled = $item['unit'] === $unit;
                $value = $item[$unit] ?? null;
                if ($value === null || $value === '' || (! $isBilled && ($item['other_is_estimate'] ?? true))) {
                    continue;
                }
                $out[$productId][$unit] = ($out[$productId][$unit] ?? 0) + (float) $value;
            }
        }

        return $out;
    }

    /** Stores an authorized override on the invoice and audits it, with the shortage that was shown. */
    private function recordOverride(TraderExport $export, ?array $override): TraderExport
    {
        if ($override === null) {
            return $export;
        }
        $export->forceFill([
            'stock_override_reason' => $override['reason'],
            'stock_override_by_user_id' => auth()->id(),
            'stock_override_at' => now(),
            'stock_shortage' => $override['shortages'],
        ])->save();

        $this->audit->record(AuditEntity::TRADER_EXPORT, $export->id, AuditAction::STOCK_OVERRIDE, [
            'record' => $export->invoice_no,
            'reason' => $override['reason'],
            'after' => ['shortages' => $override['shortages']],
            'summary' => sprintf('Stock override on %s: %s', $export->invoice_no, collect($override['shortages'])
                ->map(fn ($s) => sprintf('%s short %s %s', $s['product'], rtrim(rtrim(number_format($s['deficit'], 3, '.', ','), '0'), '.'), $s['unit'] === 'ton' ? 'TON' : 'Feet'))
                ->implode('; ')),
        ]);

        return $this->fresh($export);
    }

    /** <PREFIX>-<YEAR>-<NNN>, per year, counting cancelled invoices so a number is never reused. */
    public function nextInvoiceNo(string $date): string
    {
        $prefix = $this->settings->all()['invoice_prefix'].'-'.substr($date, 0, 4).'-';
        $max = TraderExport::withTrashed()->where('invoice_no', 'like', $prefix.'%')->pluck('invoice_no')
            ->map(fn ($no) => (int) substr($no, strlen($prefix)))->max() ?? 0;

        return $prefix.str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }

    /**
     * Optional transport cost. Like NV No. / Truck No., only written when the
     * request sends it, so an edit that leaves it out never clears it; blank
     * clears it on purpose.
     *
     * @return array<string, float|null>
     */
    private static function transportCost(array $p): array
    {
        if (! array_key_exists('transport_cost', $p)) {
            return [];
        }
        $value = $p['transport_cost'];

        return ['transport_cost' => $value === null || $value === '' ? null : round((float) $value, 2)];
    }

    private function writeItems(TraderExport $export, array $items, ?float $keepFactor): void
    {
        $factor = $keepFactor ?? $this->settings->feetPerTon();
        $total = 0.0;

        foreach ($items as $item) {
            $qty = TonFeet::resolve(
                $item['unit'],
                isset($item['ton']) ? (float) $item['ton'] : null,
                isset($item['feet']) ? (float) $item['feet'] : null,
                (bool) ($item['other_is_estimate'] ?? true),
                $factor,
            );
            $line = round(TonFeet::billed($item['unit'], $qty) * (float) $item['rate'], 2);
            $total += $line;

            $export->items()->create($qty + [
                'product_id' => $item['product_id'],
                'unit' => $item['unit'],
                'rate' => $item['rate'],
                'line_total' => $line,
                'feet_per_ton' => $factor,
            ]);
        }

        $export->update(['total' => round($total, 2)]);
    }

    /** The receivables debit, and the optional "paid now" payment, kept in step with the invoice. */
    private function writeLedger(TraderExport $export, array $p, ?string $reason = null): void
    {
        $export->load('ledgerEntries');
        $paid = round((float) ($p['paid_amount'] ?? 0), 2);
        if ($paid > $export->total) {
            throw new BusinessRuleException('Paid now cannot be more than the invoice total.');
        }

        $customer = Customer::findOrFail($export->customer_id);
        $saleAttributes = [
            'customer_id' => $customer->id,
            'date' => $export->date->toDateString(),
            'type' => 'sale',
            'reference' => $export->invoice_no,
            'description' => "Export {$export->invoice_no}",
            'debit' => $export->total,
            'credit' => 0,
            'trader_export_id' => $export->id,
        ];
        ($sale = $export->saleEntry()) ? $sale->update($saleAttributes) : CustomerTransaction::create($saleAttributes);

        $payment = $export->payment();
        // A different customer means a different payer: re-record rather than move money between customers.
        if ($payment && ($paid <= 0 || $payment->customer_id !== $customer->id)) {
            $this->customerLedger->voidPayment($payment, $reason ?? 'Export paid-now amount changed');
            $payment = null;
        }
        if ($paid <= 0) {
            return;
        }

        $fields = [
            'date' => $export->date->toDateString(),
            'amount' => $paid,
            'account_id' => $p['paid_account_id'],
            'method' => null,
        ];
        if ($payment) {
            $this->customerLedger->updatePayment($payment, $fields, $reason);
        } else {
            $payment = $this->customerLedger->recordPayment($fields + [
                'customer_id' => $customer->id,
                'description' => "Paid with {$export->invoice_no}",
                'details' => "Payment for {$export->invoice_no} — {$customer->name}",
            ]);
            $payment->forceFill(['trader_export_id' => $export->id])->save();
        }
    }

    private function fresh(TraderExport $export): TraderExport
    {
        return $export->fresh(['items.product', 'customer', 'ledgerEntries']);
    }

    private function snapshot(TraderExport $export): array
    {
        return [
            'invoice_no' => $export->invoice_no,
            'date' => $export->date->toDateString(),
            'customer' => $export->customer?->name,
            'total' => $export->total,
            'transport_cost' => $export->transport_cost,
            'paid_amount' => $export->paid_amount,
            'items' => $export->items->map(fn ($i) => [
                'product' => $i->product?->name, 'unit' => $i->unit, 'ton' => $i->ton, 'feet' => $i->feet,
                'ton_estimated' => $i->ton_estimated, 'feet_estimated' => $i->feet_estimated,
                'rate' => $i->rate, 'line_total' => $i->line_total,
            ])->all(),
        ];
    }

    private function money(float $amount): string
    {
        return '৳'.number_format($amount, 2);
    }
}
