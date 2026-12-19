<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;

/**
 * A Bhuiyan Traders raw material — what an import brings in (e.g. Raw
 * Limestone). Counted in Raw Material Stock, never in Finished Goods Stock.
 */
class TraderRawMaterial extends Model
{
    use BelongsToCompany;

    protected $fillable = ['code', 'name', 'active'];

    protected function casts(): array
    {
        return ['active' => 'boolean'];
    }
}
