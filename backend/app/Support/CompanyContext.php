<?php

namespace App\Support;

use InvalidArgumentException;

/**
 * Which company's books the current request (or command) is working on.
 *
 * Registered as a *scoped* singleton (AppServiceProvider), so it is fresh for
 * every request. It never guesses:
 *   - a web request starts with NO company; its route group sets one
 *     (`company:industry` for Bhuiyan Industry's API, `company:traders` for
 *     /api/traders) — see routes/api.php;
 *   - console work (artisan, seeders, migrations, tests) starts on Bhuiyan
 *     Industry explicitly, which is what it has always operated on.
 * Touching company-scoped data with no company set throws
 * MissingCompanyContextException instead of silently picking one.
 */
class CompanyContext
{
    public function __construct(private ?string $company = null)
    {
        if ($company !== null) {
            $this->set($company);
        }
    }

    public function current(): string
    {
        return $this->company ?? throw new MissingCompanyContextException;
    }

    /** The company if one is set — for code that must not fail without one (e.g. audit logging of sign-ins). */
    public function currentOrNull(): ?string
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

    /** Back to "no company" — used by tests proving nothing falls back silently. */
    public function clear(): void
    {
        $this->company = null;
    }

    /** Runs $callback with another company's books, then restores the previous state (including "none"). */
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
