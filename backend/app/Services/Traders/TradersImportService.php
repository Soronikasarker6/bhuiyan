<?php

namespace App\Services\Traders;

use App\Exceptions\BusinessRuleException;
use App\Models\Category;
use App\Models\TraderImport;
use App\Models\Transaction;
use App\Services\AuditLogger;
use App\Support\AuditAction;
use App\Support\AuditEntity;
use Illuminate\Support\Facades\DB;

/**
 * Bhuiyan Traders imports (boat loads).
 *
 *   Total = quantity in the billed unit × that unit's price (confirmed rule:
 *   one unit per import). The other unit is an estimate unless the user
 *   entered an actual measurement (TonFeet).
 *   "Paid now" is a Cash Out from a Traders account, linked by
 *   transactions.trader_import_id and kept in step on edit and delete; it can
 *   only change from here (LedgerService refuses to edit it directly).
 *
 * Stock: an import brings in raw material (`raw_material_id`) and adds to
 * Raw Material Stock only — never to a finished product. A legacy import
 * (recorded before raw stock existed, with a finished product or none) keeps
 * that as it is on every edit: reclassifying it needs separate approval.
 *
 * Runs in the Traders company context (route group), so every query and new
 * row is Traders'.
 */
class TradersImportService
{
    public const PAYMENT_CATEGORY = 'Import Payment';

    public function __construct(
        private TradersSettings $settings,
        private AuditLogger $audit,
    ) {}

    public function create(array $payload): TraderImport
    {
        return DB::transaction(function () use ($payload) {
            $import = TraderImport::create($this->attributes($payload) + [
                'reference_no' => $this->nextReferenceNo($payload['date']),
                'raw_material_id' => $payload['raw_material_id'],
                'product_id' => null,
            ]);
            $this->syncPayment($import, $payload);

            $this->audit->record(AuditEntity::TRADER_IMPORT, $import->id, AuditAction::CREATE, [
                'record' => $this->label($import),
                'after' => $this->audit->snapshot($import->fresh('payment')),
                'summary' => sprintf('Recorded import from %s · %s', $import->boat_name, $this->money($import->total)),
            ]);

            return $import->fresh('payment');
        });
    }

    public function update(TraderImport $import, array $payload, ?string $reason = null): TraderImport
    {
        return DB::transaction(function () use ($import, $payload, $reason) {
            $before = $this->audit->snapshot($import->load('payment'));
            // Editing keeps the factor the record was made with unless the
            // estimate is recalculated, so changing Settings later never
            // rewrites history.
            // A legacy import keeps its product (or none); a raw import may change raw material.
            $item = $import->isLegacy() ? [] : ['raw_material_id' => $payload['raw_material_id']];
            $import->update($this->attributes($payload, $import->feet_per_ton) + $item);
            $this->syncPayment($import, $payload);

            $this->audit->recordUpdate(AuditEntity::TRADER_IMPORT, $import->id, $before, $import->fresh('payment'), [
                'record' => $this->label($import),
                'reason' => $reason,
            ]);

            return $import->fresh('payment');
        });
    }

    /** Cancelled, not erased: the record and its payment stay in history, voided. */
    public function void(TraderImport $import, ?string $reason = null): void
    {
        DB::transaction(function () use ($import, $reason) {
            $before = $this->audit->snapshot($import->load('payment'));
            if ($import->payment) {
                $this->voidTransaction($import->payment, $reason);
            }
            $import->forceFill(['voided_by_user_id' => auth()->id(), 'void_reason' => $reason])->save();
            $import->delete();

            $this->audit->record(AuditEntity::TRADER_IMPORT, $import->id, AuditAction::VOID, [
                'record' => $this->label($import),
                'before' => $before,
                'reason' => $reason,
                'summary' => sprintf('Cancelled import from %s · %s', $import->boat_name, $this->money($import->total)),
            ]);
        });
    }

    private function attributes(array $p, ?float $keepFactor = null): array
    {
        $factor = $keepFactor ?? $this->settings->feetPerTon();
        $qty = TonFeet::resolve(
            $p['unit'],
            isset($p['ton']) ? (float) $p['ton'] : null,
            isset($p['feet']) ? (float) $p['feet'] : null,
            (bool) ($p['other_is_estimate'] ?? true),
            $factor,
        );
        $price = (float) ($p['unit'] === 'ton' ? $p['price_per_ton'] : $p['price_per_feet']);

        return $qty + [
            'date' => $p['date'],
            'boat_name' => trim($p['boat_name']),
            'unit' => $p['unit'],
            'price_per_ton' => $p['price_per_ton'] ?? null,
            'price_per_feet' => $p['price_per_feet'] ?? null,
            'total' => round(TonFeet::billed($p['unit'], $qty) * $price, 2),
            'feet_per_ton' => $factor,
            'notes' => $p['notes'] ?? null,
        ] + self::references($p);
    }

    /**
     * NV No. / Truck No. — optional. Only the keys the request sends are
     * written, so an edit from a client that leaves them out never clears
     * them; an empty value clears on purpose.
     *
     * @return array<string, string|null>
     */
    public static function references(array $p): array
    {
        $out = [];
        foreach (['nv_no', 'truck_no'] as $key) {
            if (array_key_exists($key, $p)) {
                $value = trim((string) ($p[$key] ?? ''));
                $out[$key] = $value === '' ? null : $value;
            }
        }

        return $out;
    }

    /** Adds, updates or voids the linked Cash Out so it always matches "paid now". */
    private function syncPayment(TraderImport $import, array $p): void
    {
        $paid = round((float) ($p['paid_amount'] ?? 0), 2);
        if ($paid > $import->total) {
            throw new BusinessRuleException('Paid now cannot be more than the import total.');
        }

        $existing = Transaction::where('trader_import_id', $import->id)->first();
        if ($paid <= 0) {
            if ($existing) {
                $this->voidTransaction($existing, 'Import payment removed');
            }

            return;
        }

        $category = Category::firstOrCreate(['name' => self::PAYMENT_CATEGORY, 'direction' => 'out']);
        $attributes = [
            'date' => $import->date->toDateString(),
            'details' => "Import payment — {$import->boat_name}",
            'account_id' => $p['paid_account_id'],
            'direction' => 'out',
            'category_id' => $category->id,
            'category_name' => $category->name,
            'amount' => $paid,
            'trader_import_id' => $import->id,
        ];
        $existing ? $existing->update($attributes) : Transaction::create($attributes);
    }

    private function voidTransaction(Transaction $transaction, ?string $reason): void
    {
        $transaction->forceFill(['voided_by_user_id' => auth()->id(), 'void_reason' => $reason])->save();
        $transaction->delete();
    }

    private function label(TraderImport $import): string
    {
        return 'IMP-'.str_pad((string) $import->id, 5, '0', STR_PAD_LEFT);
    }

    private function money(float $amount): string
    {
        return '৳'.number_format($amount, 2);
    }

    /** IMP-<year>-<nnn>, never reused (cancelled imports keep theirs). */
    public function nextReferenceNo(string $date): string
    {
        $prefix = 'IMP-'.substr($date, 0, 4).'-';
        $max = TraderImport::withTrashed()->where('reference_no', 'like', $prefix.'%')->pluck('reference_no')
            ->map(fn ($no) => (int) substr($no, strlen($prefix)))->max() ?? 0;

        return $prefix.str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }
}
