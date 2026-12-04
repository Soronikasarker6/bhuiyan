<?php

namespace App\Models\Concerns;

use App\Support\CompanyContext;
use Illuminate\Database\Eloquent\Builder;

/**
 * Keeps a model's rows inside one company's books.
 *
 * A global scope limits every query — lists, sums, route-model binding,
 * relations — to the current {@see CompanyContext} company, and new rows are
 * stamped with it. Because the context defaults to Bhuiyan Industry, every
 * existing query in the application is unchanged; a Bhuiyan Traders row can
 * only be seen or touched from a route that switched the context to traders.
 *
 * `withoutGlobalScope('company')` is the deliberate escape hatch (used by the
 * JSON backup export, which must include both companies).
 */
trait BelongsToCompany
{
    public static function bootBelongsToCompany(): void
    {
        static::addGlobalScope('company', function (Builder $query) {
            $query->where($query->getModel()->qualifyColumn('company'), app(CompanyContext::class)->current());
        });

        static::creating(function ($model) {
            $model->company ??= app(CompanyContext::class)->current();
        });
    }

    /** Keeps bulk force-deletes company-scoped too — see CompanyScopedBuilder. */
    public function newEloquentBuilder($query): CompanyScopedBuilder
    {
        return new CompanyScopedBuilder($query);
    }

    /** Rows of one specific company, regardless of the current context. */
    public function scopeOfCompany(Builder $query, string $company): Builder
    {
        return $query->withoutGlobalScope('company')->where($this->qualifyColumn('company'), $company);
    }
}
