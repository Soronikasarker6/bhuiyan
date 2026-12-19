<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * A Bhuiyan Traders import (a boat load). See the trader_imports migration for the TON/Feet rules.
 *
 * Imports bring in raw material (`raw_material_id`) and count in Raw Material
 * Stock. Imports recorded before raw stock existed carry a finished product
 * (`product_id`) or nothing; they are "Legacy — Pending Classification" and
 * stay counted as before until a separately approved reclassification.
 */
class TraderImport extends Model
{
    use BelongsToCompany, SoftDeletes;

    protected $fillable = [
        'reference_no', 'date', 'boat_name', 'product_id', 'raw_material_id', 'nv_no', 'truck_no', 'unit', 'ton', 'feet', 'ton_estimated', 'feet_estimated',
        'price_per_ton', 'price_per_feet', 'total', 'feet_per_ton', 'notes', 'voided_by_user_id', 'void_reason',
    ];

    protected $appends = ['paid_amount', 'paid_account_id'];

    protected function casts(): array
    {
        return [
            'date' => 'date:Y-m-d',
            'ton' => 'float', 'feet' => 'float',
            'ton_estimated' => 'boolean', 'feet_estimated' => 'boolean',
            'price_per_ton' => 'float', 'price_per_feet' => 'float',
            'total' => 'float', 'feet_per_ton' => 'float',
        ];
    }

    public function rawMaterial(): BelongsTo
    {
        return $this->belongsTo(TraderRawMaterial::class, 'raw_material_id');
    }

    /** Recorded before raw stock existed: no raw material (a finished product, or none). */
    public function isLegacy(): bool
    {
        return $this->raw_material_id === null;
    }

    /** The "paid now" Cash Out, if any — the single source of the paid amount. */
    public function payment(): HasOne
    {
        return $this->hasOne(Transaction::class, 'trader_import_id');
    }

    public function getPaidAmountAttribute(): float
    {
        return (float) ($this->payment?->amount ?? 0);
    }

    public function getPaidAccountIdAttribute(): ?int
    {
        return $this->payment?->account_id;
    }
}
