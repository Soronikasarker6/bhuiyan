<?php

namespace App\Http\Middleware;

use App\Support\CompanyContext;
use Closure;
use Illuminate\Http\Request;

/**
 * `company:traders` — every account and transaction query in this request
 * reads and writes Bhuiyan Traders' books only (see BelongsToCompany).
 *
 * The previous company is always restored afterwards. Where the application
 * container outlives a request (long-running workers, the test suite), a
 * context left set would silently point the *next* request — an Industry
 * one — at Traders' books.
 */
class SetCompanyContext
{
    public function handle(Request $request, Closure $next, string $company)
    {
        return app(CompanyContext::class)->run($company, fn () => $next($request));
    }
}
