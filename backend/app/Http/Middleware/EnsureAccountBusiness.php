<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;

/**
 * Industry and Traders have separate user accounts (`users.business`). An
 * Industry account may only call Industry routes and a Traders account only
 * `traders.*` routes; sign-out, "who am I" and keep-alive work for both.
 */
class EnsureAccountBusiness
{
    private const SHARED = ['api/logout', 'api/me', 'api/session/keep-alive'];

    public function handle(Request $request, Closure $next)
    {
        $user = $request->user();
        if (! $user || $request->is(...self::SHARED)) {
            return $next($request);
        }

        $needed = $request->routeIs('traders.*') ? 'traders' : 'industry';
        if (($user->business ?? 'industry') !== $needed) {
            return response()->json([
                'message' => $needed === 'traders'
                    ? 'This account cannot open Bhuiyan Traders. Sign in with a Bhuiyan Traders account.'
                    : 'This account cannot open Bhuiyan Industry. Sign in with a Bhuiyan Industry account.',
            ], 403);
        }

        return $next($request);
    }
}
