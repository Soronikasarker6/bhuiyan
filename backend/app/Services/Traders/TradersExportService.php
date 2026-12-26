<?php

namespace App\Services\Traders;

use App\Exceptions\BusinessRuleException;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\TraderExport;
use App\Services\AuditLogger;
use App\Services\CustomerLedgerService;
use App\Support\AuditAction;
use App\Support\AuditEntity;
use Illuminate\Support\Facades\DB;

/**
 * Bhuiyan Traders export (sales) invoices.
 *
 * Each line is billed in ONE unit — TON or Feet — and its total is quantity
 * in that unit × that unit's rate; the other unit is only an estimate unless
 * the user entered an actual measurement (TonFeet). The invoice total is the
 * sum of its lines.
 *
 * Accounting, in Traders' books:
 *   - the product lines debit the customer's receivables ledger (type `sale`,
 *     the invoice total);
 *   - an optional transportation cost is its own debit (type `other`,
 *     "Transportation Cost — <invoice>"), so the customer owes products +
 *     transportation;
 *   - an optional "paid now", up to that grand total, is a customer payment
 *     (CustomerLedgerService), which also writes the Traders Cash In; later
 *     payments reduce the due.
 * Every ledger row carries trader_export_id and is updated in place on an
 * edit; the paid amount is read from the payment row, never stored twice.
 * Charging transportation never writes a Cash & Bank entry.
 */
class TradersExportService
{
    public function __construct(
        private TradersSettings $settings,
        private CustomerLedgerService $customerLedger,
        private AuditLogger $audit,
    ) {}

    public function create(array $payload): TraderExport
    {
        return DB::transaction(function () use ($payload) {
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

            return $export;
        });
    }

    public function update(TraderExport $export, array $payload, ?string $reason = null): TraderExport
    {
        return DB::transaction(function () use ($export, $payload, $reason) {
            $export = self::lock($export);
            $before = $this->snapshot($this->fresh($export));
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

            return $export;
        });
    }

    /** Cancelled, not erased: the invoice, its debits and its payment are voided and kept in history. */
    public function void(TraderExport $export, ?string $reason = null): void
    {
        DB::transaction(function () use ($export, $reason) {
            $export = $this->fresh(self::lock($export));
            $before = $this->snapshot($export);

            if ($payment = $export->payment()) {
                $this->customerLedger->voidPayment($payment, $reason ?? "Export {$export->invoice_no} cancelled");
            }
            if ($sale = $export->saleEntry()) {
                $sale->forceFill(['voided_by_user_id' => auth()->id(), 'void_reason' => $reason])->save();
                $sale->delete();
            }
            if ($transport = $export->transportEntry()) {
                $transport->forceFill(['voided_by_user_id' => auth()->id(), 'void_reason' => $reason])->save();
                $transport->delete();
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
        $transport = round((float) ($export->transport_cost ?? 0), 2);
        if ($paid > round((float) $export->total + $transport, 2)) {
            throw new BusinessRuleException($transport > 0
                ? 'Paid now cannot be more than the grand total (products + transportation cost).'
                : 'Paid now cannot be more than the invoice total.');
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
        $this->writeTransport($export, $customer, $transport, $reason);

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

    /**
     * The transportation debit: created when the invoice has a cost and none
     * exists, updated in place when it has one, voided (kept in history) when
     * the cost is cleared. Never a second row.
     */
    private function writeTransport(TraderExport $export, Customer $customer, float $cost, ?string $reason): void
    {
        $entry = $export->transportEntry();
        if ($cost <= 0) {
            if ($entry) {
                $entry->forceFill(['voided_by_user_id' => auth()->id(), 'void_reason' => $reason ?? "Transportation cost removed from {$export->invoice_no}"])->save();
                $entry->delete();
            }

            return;
        }

        $attributes = [
            'customer_id' => $customer->id,
            'date' => $export->date->toDateString(),
            'type' => 'other',
            'reference' => $export->invoice_no,
            'description' => "Transportation Cost — {$export->invoice_no}",
            'debit' => $cost,
            'credit' => 0,
            'trader_export_id' => $export->id,
        ];
        $entry ? $entry->update($attributes) : CustomerTransaction::create($attributes);
    }

    /**
     * The invoice row, locked for the rest of the transaction, so two saves or
     * a save and a cancellation of the same invoice run one after another and
     * never write two transportation debits.
     */
    private static function lock(TraderExport $export): TraderExport
    {
        return TraderExport::whereKey($export->getKey())->lockForUpdate()->firstOrFail();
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
