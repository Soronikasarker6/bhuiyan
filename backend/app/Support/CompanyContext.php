<?php

namespace App\Support;

use App\Http\Middleware\SetCompanyContext;
use InvalidArgumentException;

/**
 * Which company's books the current request (or command) is working on.
 *
 * Registered as a *scoped* singleton (AppServiceProvider), so it is reset for
 * every request — including under long-running workers, where a plain static
 * would leak one request's company into the next. It defaults to Bhuiyan
 * Industry: every existing route, report, seeder and command keeps seeing
 * exactly the records it always did. Only the `company:traders` route
 * middleware ({@see SetCompanyContext}) switches it.
 */
class CompanyContext
{
    private string $company = Company::INDUSTRY;

    public function current(): string
    {
        return $this->company;
    }

    public function is(string $company): bool
    {
        return $this->company === $company;
    }

    public function set(string $company): void
    {
        if (! in_array($company, Company::all(), true)) {
            throw new InvalidArgumentException("Unknown company [{$company}].");
        }
        $this->company = $company;
    }

    /** Runs $callback with another company's books, then restores the previous one. */
    public function run(string $company, callable $callback): mixed
    {
        $previous = $this->company;
        $this->set($company);
        try {
            return $callback();
        } finally {
            $this->company = $previous;
        }
    }
}
