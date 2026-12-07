<?php

namespace App\Services\Traders;

use App\Exceptions\BusinessRuleException;
use App\Models\Account;
use App\Models\CustomerTransaction;
use App\Models\TraderMoneyReceipt;
use App\Models\Transaction;
use App\Services\AuditLogger;
use App\Services\CustomerLedgerService;
use App\Support\AuditAction;
use App\Support\AuditEntity;
use Illuminate\Support\Facades\DB;

/**
 * Bhuiyan Traders' Money Receipts.
 *
 *   create  → one customer payment (CustomerLedgerService::recordPayment, no
 *             account), so the due/advance changes now; NO Cash & Bank row.
 *   post    → the one Cash & Bank "Cash In", linked to the SAME customer
 *             payment and to this receipt — no second customer entry; a
 *             receipt can be posted only once (status check under a row lock
 *             plus a unique column on transactions).
 *   cancel / bounce → the customer payment is voided (and its Cash & Bank
 *             row, if it was posted), so an uncollected cheque never stays
 *             counted as paid. The receipt row is kept with its status.
 */
class TradersMoneyReceiptService
{
    public function __construct(private CustomerLedgerService $ledger, private AuditLogger $audit) {}

    public function nextReceiptNo(?string $date = null): string
    {
        $year = substr($date ?? now()->toDateString(), 0, 4);
        $prefix = "MR-{$year}-";
        $max = TraderMoneyReceipt::query()->where('receipt_no', 'like', $prefix.'%')->pluck('receipt_no')
            ->map(fn ($no) => (int) substr($no, strlen($prefix)))->max() ?? 0;

        return $prefix.str_pad((string) ($max + 1), 3, '0', STR_PAD_LEFT);
    }

    public function create(array $data): TraderMoneyReceipt
    {
        return DB::transaction(function () use ($data) {
            $receipt = TraderMoneyReceipt::create($this->fields($data) + [
                'receipt_no' => $this->nextReceiptNo($data['date']),
                'customer_id' => $data['customer_id'],
                'status' => 'pending',
            ]);

            $payment = $this->ledger->recordPayment([
                'customer_id' => $receipt->customer_id,
                'date' => $receipt->date->toDateString(),
                'amount' => $receipt->amount,
                'method' => $receipt->method,
                'description' => $this->paymentDescription($receipt),
            ]);
            $receipt->update(['customer_transaction_id' => $payment->id]);

            $this->audit->record(AuditEntity::TRADER_MONEY_RECEIPT, $receipt->id, AuditAction::CREATE, [
                'record' => $receipt->receipt_no,
                'after' => $this->audit->snapshot($receipt->fresh()),
                'summary' => sprintf('Money receipt %s: ৳%s from %s (%s)', $receipt->receipt_no, number_format($receipt->amount, 2), $receipt->customer->name, $receipt->method),
            ]);

            return $receipt->fresh();
        });
    }

    /** Only a pending receipt can be edited; the customer it belongs to never changes. */
    public function update(TraderMoneyReceipt $receipt, array $data): TraderMoneyReceipt
    {
        return DB::transaction(function () use ($receipt, $data) {
            $receipt = TraderMoneyReceipt::whereKey($receipt->id)->lockForUpdate()->firstOrFail();
            if ($receipt->status !== 'pending') {
                throw new BusinessRuleException('Only a receipt that is still pending deposit can be edited.');
            }
            $before = $this->audit->snapshot($receipt);
            $receipt->update($this->fields($data));

            $payment = $receipt->customerTransaction;
            if ($payment) {
                $payment->update([
                    'date' => $receipt->date->toDateString(),
                    'credit' => $receipt->amount,
                    'method' => $receipt->method,
                    'description' => $this->paymentDescription($receipt),
                ]);
            }

            $this->audit->recordUpdate(AuditEntity::TRADER_MONEY_RECEIPT, $receipt->id, $before, $receipt->fresh(), ['record' => $receipt->receipt_no]);

            return $receipt->fresh();
        });
    }

    public function post(TraderMoneyReceipt $receipt, int $accountId, string $date): TraderMoneyReceipt
    {
        return DB::transaction(function () use ($receipt, $accountId, $date) {
            $receipt = TraderMoneyReceipt::whereKey($receipt->id)->lockForUpdate()->firstOrFail();
            if ($receipt->status !== 'pending') {
                throw new BusinessRuleException($receipt->status === 'posted'
                    ? 'This receipt has already been posted to Cash/Bank.'
                    : 'A '.$receipt->status.' receipt cannot be posted.');
            }
            $payment = $receipt->customerTransaction;
            if (! $payment) {
                throw new BusinessRuleException('This receipt has no customer payment to post.');
            }
            $account = Account::findOrFail($accountId);

            Transaction::create([
                'date' => $date,
                'details' => "Money receipt {$receipt->receipt_no} — {$receipt->customer->name}".($receipt->method === 'cheque' ? " (cheque {$receipt->cheque_no})" : ''),
                'account_id' => $account->id,
                'direction' => 'in',
                'category_name' => 'Customer Payment',
                'amount' => $receipt->amount,
                'customer_id' => $receipt->customer_id,
                // The same customer payment — this is its cash leg, not a new payment.
                'customer_transaction_id' => $payment->id,
                'trader_money_receipt_id' => $receipt->id,
            ]);
            $payment->update(['linked_account_id' => $account->id]);

            $before = $this->audit->snapshot($receipt);
            $receipt->update([
                'status' => 'posted',
                'posted_account_id' => $account->id,
                'posted_date' => $date,
                'posted_by_user_id' => auth()->id(),
            ]);

            $this->audit->record(AuditEntity::TRADER_MONEY_RECEIPT, $receipt->id, AuditAction::UPDATE, [
                'record' => $receipt->receipt_no,
                'before' => $before,
                'after' => $this->audit->snapshot($receipt->fresh()),
                'summary' => sprintf('Posted money receipt %s (৳%s) to %s', $receipt->receipt_no, number_format($receipt->amount, 2), $account->name),
            ]);

            return $receipt->fresh();
        });
    }

    /** `cancelled` (withdrawn) or `bounced` (cheque not honoured). Reverses the customer payment and any Cash & Bank row. */
    public function reverse(TraderMoneyReceipt $receipt, string $status, ?string $reason): TraderMoneyReceipt
    {
        return DB::transaction(function () use ($receipt, $status, $reason) {
            $receipt = TraderMoneyReceipt::whereKey($receipt->id)->lockForUpdate()->firstOrFail();
            if (! in_array($receipt->status, ['pending', 'posted'], true)) {
                throw new BusinessRuleException('This receipt is already '.$receipt->status.'.');
            }
            if ($status === 'bounced' && $receipt->method !== 'cheque') {
                throw new BusinessRuleException('Only a cheque can bounce — cancel a cash receipt instead.');
            }
            $before = $this->audit->snapshot($receipt);

            $payment = $receipt->customerTransaction;
            if ($payment && ! $payment->trashed()) {
                // Voids the customer credit and, if posted, its Cash & Bank row together.
                $this->ledger->voidPayment($payment, ($status === 'bounced' ? 'Cheque bounced' : 'Receipt cancelled')." ({$receipt->receipt_no})".($reason ? ": {$reason}" : ''));
            }

            $receipt->update(['status' => $status, 'status_reason' => $reason, 'status_changed_by_user_id' => auth()->id()]);

            $this->audit->record(AuditEntity::TRADER_MONEY_RECEIPT, $receipt->id, AuditAction::VOID, [
                'record' => $receipt->receipt_no,
                'before' => $before,
                'after' => $this->audit->snapshot($receipt->fresh()),
                'reason' => $reason,
                'summary' => sprintf('%s money receipt %s (৳%s)', $status === 'bounced' ? 'Cheque bounced on' : 'Cancelled', $receipt->receipt_no, number_format($receipt->amount, 2)),
            ]);

            return $receipt->fresh();
        });
    }

    public static function isReceiptPayment(CustomerTransaction $payment): bool
    {
        return TraderMoneyReceipt::where('customer_transaction_id', $payment->id)->exists();
    }

    private function fields(array $data): array
    {
        $cheque = $data['method'] === 'cheque';

        return [
            'date' => $data['date'],
            'description' => $data['description'] ?? null,
            'amount' => $data['amount'],
            'method' => $data['method'],
            'bank_name' => $cheque ? $data['bank_name'] : null,
            'cheque_no' => $cheque ? $data['cheque_no'] : null,
            'cheque_date' => $cheque ? $data['cheque_date'] : null,
        ];
    }

    private function paymentDescription(TraderMoneyReceipt $receipt): string
    {
        return "Money receipt {$receipt->receipt_no}".($receipt->method === 'cheque' ? " — cheque {$receipt->cheque_no}, {$receipt->bank_name}" : ' — cash');
    }
}
