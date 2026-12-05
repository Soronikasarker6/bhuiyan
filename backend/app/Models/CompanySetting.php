<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;

/** One configuration value of one company (key/value) — see TradersSettings. */
class CompanySetting extends Model
{
    use BelongsToCompany;

    protected $fillable = ['key', 'value'];
}
