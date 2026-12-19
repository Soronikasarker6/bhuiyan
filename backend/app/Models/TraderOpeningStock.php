<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * The counted opening balance of one Bhuiyan Traders raw material or one
 * finished product, at the start of `as_of`. TON and Feet are independent:
 * either may be blank (not counted), and neither is ever derived from the
 * other. Movements dated on or after `as_of` are added to it; earlier ones
 * are already part of the count.
 *
 * Removing one soft-deletes it (with who and why): it leaves the stock
 * calculation but stays in the table, as history.
 */
class TraderOpeningStock extends Model
{
    use BelongsToCompany, SoftDeletes;

    protected $fillable = ['raw_material_id', 'product_id', 'as_of', 'ton', 'feet', 'remarks', 'created_by_user_id', 'updated_by_user_id', 'removed_by_user_id', 'removal_reason'];

    protected function casts(): array
    {
        return ['as_of' => 'date:Y-m-d', 'ton' => 'float', 'feet' => 'float'];
    }

    public function rawMaterial(): BelongsTo
    {
        return $this->belongsTo(TraderRawMaterial::class, 'raw_material_id');
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(Product::class);
    }
}
