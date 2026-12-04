<?php

namespace App\Support;

use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Exists;

/**
 * Validation that respects the company split.
 *
 * Laravel's `exists:accounts,id` queries the table directly, bypassing the
 * BelongsToCompany scope — so on its own it would let a Bhuiyan Industry
 * request post money against a Bhuiyan Traders account (or the reverse).
 * This rule only accepts an account of the request's own company.
 */
class CompanyRules
{
    public static function account(): Exists
    {
        return Rule::exists('accounts', 'id')->where('company', app(CompanyContext::class)->current());
    }
}
