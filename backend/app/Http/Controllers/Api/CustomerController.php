<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Services\Traders\TradersMoneyReceiptService;
use App\Services\AuditLogger;
use App\Services\CustomerLedgerService;
use App\Support\AuditAction;
use App\Support\AuditEntity;
use App\Support\CompanyRules;
use App\Support\StaleWrite;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class CustomerController extends Controller
{
    public function __construct(
        private CustomerLedgerService $ledger,
        private AuditLogger $audit,
    ) {}

    public function index()
    {
        return Customer::orderBy('name')->get()->map(fn (Customer $c) => array_merge(
            $c->toArray(),
            $this->ledger->totals($c->id)
        ));
    }

    public function show(Customer $customer)
    {
        return array_merge($customer->toArray(), $this->ledger->totals($customer->id));
    }

    /** opening_balance is written once here, mirrored into one ledger row. */
    public function store(Request $request)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'phone' => ['nullable', 'string', 'max:40'],
            'address' => ['nullable', 'string', 'max:255'],
            'company' => ['nullable', 'string', 'max:120'],
            'opening_balance' => ['numeric'],
            // Optional, explicit form: a positive amount that is a Due (they owe)
            // or an Advance (paid ahead). Without a type, the sign of
            // opening_balance decides, as before (negative = advance).
            'opening_balance_type' => ['nullable', 'in:due,advance'],
            'opening_balance_date' => ['nullable', 'date'],
            'opening_balance_note' => ['nullable', 'string', 'max:255'],
            'notes' => ['nullable', 'string', 'max:500'],
            'active' => ['boolean'],
        ]);

        $customer = DB::transaction(function () use ($data) {
            $type = $data['opening_balance_type'] ?? null;
            $opening = (float) ($data['opening_balance'] ?? 0);
            if ($type !== null) {
                $opening = abs($opening) * ($type === 'advance' ? -1 : 1);
            }
            $data['opening_balance'] = $opening;
            $customer = Customer::create(collect($data)->except(['opening_balance_type', 'opening_balance_date', 'opening_balance_note'])->all());

            // One opening-balance entry per customer, written only here, at creation.
            if ($opening !== 0.0 && ! CustomerTransaction::where('customer_id', $customer->id)->where('type', 'opening_balance')->exists()) {
                CustomerTransaction::create([
                    'customer_id' => $customer->id,
                    'date' => $data['opening_balance_date'] ?? now()->toDateString(),
                    'type' => 'opening_balance',
                    'reference' => $this->ledger->nextReference('opening_balance'),
                    'description' => trim('Opening balance ('.($opening < 0 ? 'advance' : 'due').')'.(! empty($data['opening_balance_note']) ? ' — '.$data['opening_balance_note'] : '')),
                    'debit' => max(0, $opening),
                    'credit' => $opening < 0 ? -$opening : 0,
                ]);
            }

            return $customer;
        });

        $this->audit->record(AuditEntity::CUSTOMER, $customer->id, AuditAction::CREATE, [
            'record' => $customer->name,
            'after' => $this->audit->snapshot($customer),
            'summary' => "Added customer {$customer->name}",
        ]);

        return response()->json($customer, 201);
    }

    /** opening_balance is immutable after creation — record changes as a payment/advance/adjustment instead. */
    public function update(Request $request, Customer $customer)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'phone' => ['nullable', 'string', 'max:40'],
            'address' => ['nullable', 'string', 'max:255'],
            'company' => ['nullable', 'string', 'max:120'],
            'notes' => ['nullable', 'string', 'max:500'],
            'active' => ['boolean'],
        ]);

        $before = $this->audit->snapshot($customer);
        $customer->update($data);

        $this->audit->recordUpdate(
            AuditEntity::CUSTOMER,
            $customer->id,
            $before,
            $customer->refresh(),
            ['record' => $customer->name],
        );

        return $customer;
    }

    /** Ledger rows referencing this customer are kept, not cascaded, matching the frontend. */
    public function destroy(Customer $customer)
    {
        $before = $this->audit->snapshot($customer);
        $name = $customer->name;

        $response = $this->guardedDelete(
            fn () => $customer->delete(),
            'This customer has sales recorded against them — their ledger history is kept, but the customer row itself cannot be removed.'
        );

        // Only record it if the delete actually went through — a blocked
        // delete is not something that happened.
        if ($response->getStatusCode() === 204) {
            $this->audit->record(AuditEntity::CUSTOMER, $customer->id, AuditAction::DELETE, [
                'record' => $name,
                'before' => $before,
                'summary' => "Deleted customer {$name}",
            ]);
        }

        return $response;
    }

    public function ledger(Customer $customer)
    {
        return response()->json([
            'rows' => $this->ledger->ledgerRows($customer->id),
            'totals' => $this->ledger->totals($customer->id),
        ]);
    }

    public function payments(Request $request, Customer $customer)
    {
        $data = $request->validate([
            'date' => ['required', 'date'],
            'amount' => ['required', 'numeric', 'gt:0'],
            'method' => ['nullable', 'string', 'max:40'],
            'account_id' => ['nullable', CompanyRules::account()],
            'description' => ['nullable', 'string', 'max:255'],
            'reason' => ['nullable', 'string', 'max:255'],
        ]);

        $transaction = $this->ledger->recordPayment($data + ['customer_id' => $customer->id]);

        return response()->json($transaction, 201);
    }

    public function updatePayment(Request $request, Customer $customer, CustomerTransaction $transaction)
    {
        abort_unless(
            $transaction->customer_id === $customer->id && $transaction->type === 'payment' && ! $transaction->reference_sale_id,
            404
        );
        if (TradersMoneyReceiptService::isReceiptPayment($transaction)) {
            return response()->json(['message' => 'This payment belongs to a Money Receipt — change it on the Money Receipts page.'], 422);
        }

        $data = $request->validate([
            'date' => ['required', 'date'],
            'amount' => ['required', 'numeric', 'gt:0'],
            'method' => ['nullable', 'string', 'max:40'],
            'account_id' => ['nullable', CompanyRules::account()],
            // Optional: moves the payment to another customer of the same business.
            'customer_id' => ['nullable', CompanyRules::exists('customers')],
            'reason' => ['nullable', 'string', 'max:255'],
            'expected_updated_at' => ['nullable', 'string'],
        ]);

        // A payment collected with an invoice belongs to that invoice's customer.
        if (! empty($data['customer_id']) && (int) $data['customer_id'] !== (int) $transaction->customer_id && $transaction->trader_export_id) {
            return response()->json(['message' => 'This payment was collected with an invoice — change the customer on the invoice instead.'], 422);
        }

        if ($stale = StaleWrite::check($transaction, $data['expected_updated_at'] ?? null)) {
            return $stale;
        }

        return $this->ledger->updatePayment($transaction, $data, $data['reason'] ?? null);
    }

    public function destroyPayment(Request $request, Customer $customer, CustomerTransaction $transaction)
    {
        abort_unless(
            $transaction->customer_id === $customer->id && $transaction->type === 'payment' && ! $transaction->reference_sale_id,
            404
        );
        if (TradersMoneyReceiptService::isReceiptPayment($transaction)) {
            return response()->json(['message' => 'This payment belongs to a Money Receipt — change it on the Money Receipts page.'], 422);
        }

        $reason = $request->validate(['reason' => ['nullable', 'string', 'max:255']])['reason'] ?? null;

        $this->ledger->voidPayment($transaction, $reason);

        return response()->json(null, 204);
    }
}
