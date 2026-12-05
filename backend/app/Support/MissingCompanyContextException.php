<?php

namespace App\Support;

use LogicException;

/**
 * Company-scoped data (accounts, transactions, products, customers, …) was
 * touched without a company being chosen for the request. This is a
 * programming error — a route missing its `company:` middleware — and is
 * raised rather than silently defaulting to one company's books.
 */
class MissingCompanyContextException extends LogicException
{
    public function __construct()
    {
        parent::__construct('No company context is set for this request (missing company:industry / company:traders route middleware).');
    }
}
