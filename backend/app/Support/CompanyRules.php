<?php

namespace App\Support;

use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Exists;
use Illuminate\Validation\Rules\Unique;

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
    /** Product codes are unique within one company's catalogue, not across both businesses. */
    public static function uniqueProductCode(?int $ignoreId = null): Unique
    {
        $rule = Rule::unique('products', 'code')->where('company', app(CompanyContext::class)->current());

        return $ignoreId ? $rule->ignore($ignoreId) : $rule;
    }

    public static function account(): Exists
    {
        return self::exists('accounts');
    }

    /**
     * `exists:<table>,id`, limited to the request's own company — for every
     * company-scoped table (customers keep their books in `business`, the
     * rest in `company`).
     */
    public static function exists(string $table): Exists
    {
        $column = $table === 'customers' ? 'business' : 'company';

        return Rule::exists($table, 'id')->where($column, app(CompanyContext::class)->current());
    }
}
