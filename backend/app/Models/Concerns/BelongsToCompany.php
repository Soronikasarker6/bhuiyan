<?php

namespace App\Models\Concerns;

use App\Support\CompanyContext;
use Illuminate\Database\Eloquent\Builder;

/**
 * Keeps a model's rows inside one company's books.
 *
 * A global scope limits every query — lists, sums, route-model binding,
 * relations — to the current {@see CompanyContext} company, and new rows are
 * stamped with it. A request with no company chosen fails loudly
 * (MissingCompanyContextException) instead of guessing one.
 *
 * The column is `company`, except where a model already uses that name for
 * something else — customers.company is the customer's own company name, so
 * Customer keeps its books in `business` (override companyColumn()).
 *
 * `ofCompany()` is the deliberate escape hatch (the JSON backup export, the
 * migration), and CompanyScopedBuilder keeps bulk force-deletes scoped too.
 */
trait BelongsToCompany
{
    public static function bootBelongsToCompany(): void
    {
        static::addGlobalScope('company', function (Builder $query) {
            $model = $query->getModel();
            $query->where($model->qualifyColumn($model->companyColumn()), app(CompanyContext::class)->current());
        });

        static::creating(function ($model) {
            $column = $model->companyColumn();
            $model->{$column} ??= app(CompanyContext::class)->current();
        });
    }

    /** The column holding which business's books a row belongs to. */
    public function companyColumn(): string
    {
        return 'company';
    }

    /** Keeps bulk force-deletes company-scoped too — see CompanyScopedBuilder. */
    public function newEloquentBuilder($query): CompanyScopedBuilder
    {
        return new CompanyScopedBuilder($query);
    }

    /** Rows of one specific company, regardless of the current context. */
    public function scopeOfCompany(Builder $query, string $company): Builder
    {
        return $query->withoutGlobalScope('company')->where($this->qualifyColumn($this->companyColumn()), $company);
    }
}
