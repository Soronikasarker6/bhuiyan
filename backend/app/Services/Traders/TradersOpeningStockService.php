<?php

namespace App\Services\Traders;

use App\Exceptions\BusinessRuleException;
use App\Models\Product;
use App\Models\TraderOpeningStock;
use App\Models\TraderRawMaterial;
use App\Services\AuditLogger;
use App\Support\AuditAction;
use App\Support\AuditEntity;
use Illuminate\Support\Facades\DB;

/**
 * Opening stock for one Bhuiyan Traders raw material or finished product:
 * the counted balance at the start of the count date, TON and Feet each
 * entered on their own (blank = not counted in that unit, never derived from
 * the other). One per item, corrected in place; every change is audited.
 */
class TradersOpeningStockService
{
    public function __construct(
        private AuditLogger $audit,
        private TradersStockService $stock,
    ) {}

    /**
     * What removing an opening would do, without changing anything: the
     * item's current stock, the stock once its earlier records count again,
     * and how many records that brings back into the calculation.
     *
     * @return array<string, mixed>
     */
    public function removalPreview(TraderOpeningStock $opening): array
    {
        $isRaw = $opening->raw_material_id !== null;
        $pick = function (array $summary) use ($opening, $isRaw) {
            return $isRaw
                ? collect($summary['raw_materials'])->firstWhere('raw_material_id', $opening->raw_material_id)
                : collect($summary['finished'])->firstWhere('product_id', $opening->product_id);
        };
        $now = $pick($this->stock->summary());
        $after = $pick($this->stock->summary($opening->id));
        $reactivated = $isRaw ? (int) $now['before_opening'] : array_sum($now['before_opening']);

        return [
            'item' => $now['name'],
            'type' => $isRaw ? 'raw_material' : 'finished_product',
            'opening' => $now['opening'],
            'current' => ['ton' => $now['ton']['current'], 'feet' => $now['feet']['current']],
            'after_removal' => ['ton' => $after['ton']['current'], 'feet' => $after['feet']['current']],
            'reactivated_records' => $reactivated,
        ];
    }

    /** @param array{raw_material_id?: int|null, product_id?: int|null, as_of: string, ton?: float|null, feet?: float|null, remarks?: string|null, reason?: string|null} $data */
    public function save(array $data): TraderOpeningStock
    {
        return DB::transaction(function () use ($data) {
            $rawId = $data['raw_material_id'] ?? null;
            $productId = $data['product_id'] ?? null;
            if (($rawId === null) === ($productId === null)) {
                throw new BusinessRuleException('Choose either a raw material or a finished product.');
            }
            // Same lock the export stock check takes, so an export cannot read
            // a product's stock while its opening is being changed.
            $item = $rawId !== null
                ? TraderRawMaterial::whereKey($rawId)->lockForUpdate()->firstOrFail()
                : Product::whereKey($productId)->lockForUpdate()->firstOrFail();
            $label = $item->name;

            $opening = TraderOpeningStock::query()
                ->where($rawId !== null ? 'raw_material_id' : 'product_id', $item->id)
                ->first();
            $before = $opening ? $this->snapshot($opening, $label) : null;

            $fields = [
                'as_of' => $data['as_of'],
                'ton' => self::qty($data['ton'] ?? null),
                'feet' => self::qty($data['feet'] ?? null),
                'remarks' => isset($data['remarks']) && trim((string) $data['remarks']) !== '' ? trim($data['remarks']) : null,
                'updated_by_user_id' => auth()->id(),
            ];

            if ($opening) {
                $opening->update($fields);
                $this->audit->recordUpdate(AuditEntity::TRADER_OPENING_STOCK, $opening->id, $before, $this->snapshot($opening->fresh(), $label), [
                    'record' => "Opening stock — {$label}",
                    'reason' => $data['reason'] ?? null,
                ]);
            } else {
                $opening = TraderOpeningStock::create($fields + [
                    'raw_material_id' => $rawId,
                    'product_id' => $productId,
                    'created_by_user_id' => auth()->id(),
                ]);
                $this->audit->record(AuditEntity::TRADER_OPENING_STOCK, $opening->id, AuditAction::CREATE, [
                    'record' => "Opening stock — {$label}",
                    'after' => $this->snapshot($opening, $label),
                    'reason' => $data['reason'] ?? null,
                    'summary' => sprintf('Set opening stock of %s as of %s: %s', $label, $opening->as_of->toDateString(), self::describe($opening)),
                ]);
            }

            return $opening->fresh();
        });
    }

    /**
     * Removing an opening makes every record of the item count again. The row
     * is soft-deleted, never erased. A reason is required; the audit record keeps the removed values, count date, who
     * entered and last changed it, and the stock before and after.
     */
    public function remove(TraderOpeningStock $opening, string $reason): void
    {
        if (trim($reason) === '') {
            throw new BusinessRuleException('Give a reason for removing the opening stock.');
        }
        DB::transaction(function () use ($opening, $reason) {
            $item = $opening->raw_material_id !== null
                ? TraderRawMaterial::whereKey($opening->raw_material_id)->lockForUpdate()->first()
                : Product::whereKey($opening->product_id)->lockForUpdate()->first();
            $label = $item?->name ?? 'item';
            $preview = $this->removalPreview($opening);
            $before = $this->snapshot($opening, $label) + [
                'entered_by_user_id' => $opening->created_by_user_id,
                'entered_at' => $opening->created_at?->toISOString(),
                'last_changed_by_user_id' => $opening->updated_by_user_id,
                'last_changed_at' => $opening->updated_at?->toISOString(),
            ];
            // Kept, not erased: soft-deleted with who removed it and why.
            $opening->forceFill(['removed_by_user_id' => auth()->id(), 'removal_reason' => trim($reason)])->save();
            $opening->delete();

            $this->audit->record(AuditEntity::TRADER_OPENING_STOCK, $opening->id, AuditAction::VOID, [
                'record' => "Opening stock — {$label}",
                'before' => $before,
                'reason' => trim($reason),
                'metadata' => [
                    'stock_before_removal' => $preview['current'],
                    'stock_after_removal' => $preview['after_removal'],
                    'reactivated_records' => $preview['reactivated_records'],
                ],
                'summary' => sprintf('Removed opening stock of %s (count date %s: %s)', $label, $opening->as_of->toDateString(), self::describe($opening)),
            ]);
        });
    }

    private static function qty(mixed $value): ?float
    {
        return $value === null || $value === '' ? null : round((float) $value, 3);
    }

    private static function describe(TraderOpeningStock $o): string
    {
        $parts = [];
        if ($o->ton !== null) {
            $parts[] = rtrim(rtrim(number_format($o->ton, 3, '.', ','), '0'), '.').' TON';
        }
        if ($o->feet !== null) {
            $parts[] = rtrim(rtrim(number_format($o->feet, 3, '.', ','), '0'), '.').' Feet';
        }

        return $parts ? implode(' · ', $parts) : 'no quantity';
    }

    private function snapshot(TraderOpeningStock $o, string $label): array
    {
        return [
            'item' => $label,
            'type' => $o->raw_material_id !== null ? 'raw_material' : 'finished_product',
            'as_of' => $o->as_of->toDateString(),
            'ton' => $o->ton,
            'feet' => $o->feet,
            'remarks' => $o->remarks,
        ];
    }
}
