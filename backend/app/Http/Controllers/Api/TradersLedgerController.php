<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Account;
use App\Models\Category;
use App\Models\Transaction;

/**
 * The Bhuiyan Traders Cash & Bank Ledger's bootstrap — the same three
 * collections, in the same shape, that /app-data gives the Bhuiyan Industry
 * ledger, so the frontend reuses one ledger component for both.
 *
 * Only ever reached through the `company:traders` route group: Account and
 * Transaction are company-scoped (BelongsToCompany), so these queries return
 * Bhuiyan Traders' rows and nothing of Bhuiyan Industry's. Categories are
 * shared labels.
 */
class TradersLedgerController extends Controller
{
    public function index()
    {
        return response()->json([
            'accounts' => Account::orderBy('name')->get(),
            'categories' => Category::orderBy('name')->get(),
            'transactions' => Transaction::orderByDesc('date')->orderByDesc('id')->get(),
        ]);
    }
}
