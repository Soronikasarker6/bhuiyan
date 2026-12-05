<?php

namespace App\Support;

/**
 * The businesses whose cash & bank books this system keeps.
 *
 * Bhuiyan Industry is the main application; Bhuiyan Traders has its own,
 * entirely separate Cash & Bank Ledger (/bhuiyantraders on the frontend,
 * /api/traders/... on the API). The value is stored on `accounts.company`
 * and `transactions.company`, and {@see CompanyContext} decides which one a
 * request sees — Industry unless a route says otherwise.
 */
class Company
{
    public const INDUSTRY = 'industry';

    public const TRADERS = 'traders';

    public const LABELS = [
        self::INDUSTRY => 'Bhuiyan Industry',
        self::TRADERS => 'Bhuiyan Traders',
    ];

    /** @return list<string> */
    public static function all(): array
    {
        return array_keys(self::LABELS);
    }
}
