<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One product line of a Traders export invoice — billed in `unit` at `rate`. */
class TraderExportItem extends Model
{
    protected $fillable = [
        'trader_export_id', 'product_id', 'unit', 'ton', 'feet', 'ton_estimated', 'feet_estimated',
        'rate', 'line_total', 'feet_per_ton',
    ];

    protected function casts(): array
    {
        return [
            'ton' => 'float', 'feet' => 'float',
            'ton_estimated' => 'boolean', 'feet_estimated' => 'boolean',
            'rate' => 'float', 'line_total' => 'float', 'feet_per_ton' => 'float',
        ];
    }

    /** The invoice this line belongs to — absent when that invoice was cancelled (soft-deleted). */
    public function export(): BelongsTo
    {
        return $this->belongsTo(TraderExport::class, 'trader_export_id');
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(Product::class);
    }
}
