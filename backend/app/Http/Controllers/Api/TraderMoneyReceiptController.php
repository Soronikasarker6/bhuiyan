<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\TraderMoneyReceipt;
use App\Services\Traders\TradersMoneyReceiptService;
use App\Support\CompanyRules;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/** /api/traders/money-receipts — see TradersMoneyReceiptService for the accounting. */
class TraderMoneyReceiptController extends Controller
{
    public function __construct(private TradersMoneyReceiptService $receipts) {}

    public function index()
    {
        // `reference` (TX-000123) is not a column — Transaction appends it from
        // the id — so only real columns are selected; asking MySQL for
        // `reference` fails the whole request ("Unknown column").
        return TraderMoneyReceipt::with('cashTransaction:id,trader_money_receipt_id')->orderByDesc('date')->orderByDesc('id')->get();
    }

    public function nextNo(Request $request)
    {
        return response()->json(['receipt_no' => $this->receipts->nextReceiptNo($request->query('date'))]);
    }

    public function store(Request $request)
    {
        $data = $this->validated($request, true);

        return response()->json($this->receipts->create($data), 201);
    }

    public function update(Request $request, TraderMoneyReceipt $receipt)
    {
        return $this->receipts->update($receipt, $this->validated($request, false));
    }

    public function post(Request $request, TraderMoneyReceipt $receipt)
    {
        $data = $request->validate([
            'account_id' => ['required', CompanyRules::account()],
            'date' => ['required', 'date'],
        ]);

        return $this->receipts->post($receipt, (int) $data['account_id'], $data['date']);
    }

    public function cancel(Request $request, TraderMoneyReceipt $receipt)
    {
        $reason = $request->validate(['reason' => ['nullable', 'string', 'max:255']])['reason'] ?? null;

        return $this->receipts->reverse($receipt, 'cancelled', $reason);
    }

    public function bounce(Request $request, TraderMoneyReceipt $receipt)
    {
        $reason = $request->validate(['reason' => ['nullable', 'string', 'max:255']])['reason'] ?? null;

        return $this->receipts->reverse($receipt, 'bounced', $reason);
    }

    private function validated(Request $request, bool $creating): array
    {
        return $request->validate(array_filter([
            'customer_id' => $creating ? ['required', CompanyRules::exists('customers')] : null,
            'date' => ['required', 'date'],
            'description' => ['nullable', 'string', 'max:255'],
            'amount' => ['required', 'numeric', 'gt:0', 'max:9999999999'],
            // Optional for both businesses: decimals allowed, blank/0 = none.
            'transport_cost' => ['nullable', 'numeric', 'min:0', 'max:999999999'],
            'method' => ['required', Rule::in(['cash', 'cheque'])],
            // Cheque details are optional (both businesses): kept when given, blank when not.
            'bank_name' => ['exclude_unless:method,cheque', 'nullable', 'string', 'max:120'],
            'cheque_no' => ['exclude_unless:method,cheque', 'nullable', 'string', 'max:60'],
            'cheque_date' => ['exclude_unless:method,cheque', 'nullable', 'date'],
        ]));
    }
}
