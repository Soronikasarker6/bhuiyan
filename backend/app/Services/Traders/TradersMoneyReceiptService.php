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
 *
 * Transport cost (optional, Traders and Industry alike): the customer pays the
 * receipt amount plus the transport cost — the Grand Total. The transport
 * cost is charged to the customer as one debit row (type `other`, linked by
 * `transport_charge_transaction_id`), and the receipt's one payment credits
 * the Grand Total, so the customer's due drops by the receipt amount only.
 * Posting deposits the Grand Total in the same single Cash In — never a second
 * one for transport. Editing keeps both rows in step (the charge is added,
 * changed or voided — never duplicated); cancelling or bouncing voids both.
 * The payment names its charge (`charge_transaction_id`), so allocation
 * settles the transport charge first and only the receipt amount is applied
 * to invoices (CustomerLedgerService::settlement).
 * The charge is not linked to any invoice: transport recorded on a Traders
 * Export or an Industry Sale is never billed to the customer, so it cannot be
 * charged twice.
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
            $receipt = TraderMoneyReceipt::create($this->fields($data) + $this->transportFields($data) + [
                'receipt_no' => $this->nextReceiptNo($data['date']),
                'customer_id' => $data['customer_id'],
                'status' => 'pending',
            ]);

            // The charge is written first, so on the same date the ledger reads
            // "transport charged, then the Grand Total paid".
            $this->syncTransportCharge($receipt);

            $payment = $this->ledger->recordPayment([
                'customer_id' => $receipt->customer_id,
                'date' => $receipt->date->toDateString(),
                'amount' => $receipt->grandTotal(),
                'method' => $receipt->method,
                'description' => $this->paymentDescription($receipt),
            ]);
            // The payment names its own transport charge, so allocation pays
            // that charge first and only the receipt amount reaches invoices.
            if ($receipt->transport_charge_transaction_id) {
                $payment->update(['charge_transaction_id' => $receipt->transport_charge_transaction_id]);
            }
            $receipt->update(['customer_transaction_id' => $payment->id]);

            $this->audit->record(AuditEntity::TRADER_MONEY_RECEIPT, $receipt->id, AuditAction::CREATE, [
                'record' => $receipt->receipt_no,
                'after' => $this->audit->snapshot($receipt->fresh()),
                'summary' => sprintf('Money receipt %s: %s from %s (%s)', $receipt->receipt_no, $this->amountText($receipt), $receipt->customer->name, $receipt->method),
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
            $receipt->update($this->fields($data) + $this->transportFields($data));

            $this->syncTransportCharge($receipt);

            $payment = $receipt->customerTransaction;
            if ($payment) {
                $payment->update([
                    'date' => $receipt->date->toDateString(),
                    'credit' => $receipt->grandTotal(),
                    'method' => $receipt->method,
                    'description' => $this->paymentDescription($receipt),
                    // Follows the charge: a new one when transport was added,
                    // none once it was cleared.
                    'charge_transaction_id' => $receipt->transport_charge_transaction_id,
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

            // One Cash In for everything the customer handed over — the Grand
            // Total. Transport never gets a Cash In of its own.
            Transaction::create([
                'date' => $date,
                'details' => "Money receipt {$receipt->receipt_no} — {$receipt->customer->name}".($receipt->method === 'cheque' ? ' ('.self::chequeText($receipt).')' : ''),
                'account_id' => $account->id,
                'direction' => 'in',
                'category_name' => 'Customer Payment',
                'amount' => $receipt->grandTotal(),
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
                'summary' => sprintf('Posted money receipt %s (%s) to %s', $receipt->receipt_no, $this->amountText($receipt), $account->name),
            ]);

            return $receipt->fresh();
        });
    }

    /** `cancelled` (withdrawn) or `bounced` (cheque not honoured). Reverses the customer payment, the transport charge and any Cash & Bank row. */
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
            $voidReason = ($status === 'bounced' ? 'Cheque bounced' : 'Receipt cancelled')." ({$receipt->receipt_no})".($reason ? ": {$reason}" : '');

            $payment = $receipt->customerTransaction;
            if ($payment && ! $payment->trashed()) {
                // Voids the customer credit and, if posted, its Cash & Bank row together.
                $this->ledger->voidPayment($payment, $voidReason);
            }
            // The transport charge goes with it, so the due returns exactly to
            // where it was before the receipt. The link is kept (the row is
            // voided, not deleted) so the history still shows which it was.
            $this->voidCharge($receipt->transportCharge, $voidReason);

            $receipt->update(['status' => $status, 'status_reason' => $reason, 'status_changed_by_user_id' => auth()->id()]);

            $this->audit->record(AuditEntity::TRADER_MONEY_RECEIPT, $receipt->id, AuditAction::VOID, [
                'record' => $receipt->receipt_no,
                'before' => $before,
                'after' => $this->audit->snapshot($receipt->fresh()),
                'reason' => $reason,
                'summary' => sprintf('%s money receipt %s (%s)', $status === 'bounced' ? 'Cheque bounced on' : 'Cancelled', $receipt->receipt_no, $this->amountText($receipt)),
            ]);

            return $receipt->fresh();
        });
    }

    public static function isReceiptPayment(CustomerTransaction $payment): bool
    {
        // Grouped, so the company scope applies to both conditions.
        return TraderMoneyReceipt::where(fn ($q) => $q
            ->where('customer_transaction_id', $payment->id)
            ->orWhere('transport_charge_transaction_id', $payment->id))
            ->exists();
    }

    private function fields(array $data): array
    {
        $cheque = $data['method'] === 'cheque';

        return [
            'date' => $data['date'],
            'description' => $data['description'] ?? null,
            'amount' => $data['amount'],
            'method' => $data['method'],
            // Optional: a cheque may be recorded before its details are known.
            'bank_name' => $cheque ? self::optional($data['bank_name'] ?? null) : null,
            'cheque_no' => $cheque ? self::optional($data['cheque_no'] ?? null) : null,
            'cheque_date' => $cheque ? self::optional($data['cheque_date'] ?? null) : null,
        ];
    }

    /**
     * The optional transport cost. Like the one on a sale or export, it is
     * only written when the request sends it, so an edit that leaves it out
     * keeps it; blank or zero clears it (no charge, stored as null).
     *
     * @return array<string, float|null>
     */
    private function transportFields(array $data): array
    {
        if (! array_key_exists('transport_cost', $data)) {
            return [];
        }
        $value = $data['transport_cost'];
        $cost = $value === null || $value === '' ? 0.0 : round((float) $value, 2);

        return ['transport_cost' => $cost > 0 ? $cost : null];
    }

    /**
     * Brings the transport charge row in line with the receipt: written when
     * the receipt has a transport cost and none exists yet, updated in place
     * when it has one, voided when the cost was cleared. Never a second row.
     */
    private function syncTransportCharge(TraderMoneyReceipt $receipt): void
    {
        $cost = (float) ($receipt->transport_cost ?? 0);
        $charge = $receipt->transportCharge;

        if ($cost <= 0) {
            if ($charge) {
                $this->voidCharge($charge, "Transport cost removed ({$receipt->receipt_no})");
                $receipt->update(['transport_charge_transaction_id' => null]);
            }

            return;
        }

        $row = [
            'date' => $receipt->date->toDateString(),
            'debit' => $cost,
            'description' => "Transport charge — money receipt {$receipt->receipt_no}",
        ];

        if ($charge) {
            $charge->update($row);

            return;
        }

        $charge = CustomerTransaction::create($row + [
            'customer_id' => $receipt->customer_id,
            'type' => 'other',
            'reference' => $this->ledger->nextReference('other'),
            'credit' => 0,
        ]);
        $receipt->update(['transport_charge_transaction_id' => $charge->id]);
    }

    /** Voids the charge the way a payment is voided — kept behind the audit trail, out of the balance. */
    private function voidCharge(?CustomerTransaction $charge, string $reason): void
    {
        if (! $charge || $charge->trashed()) {
            return;
        }
        $charge->forceFill(['voided_by_user_id' => auth()->id(), 'void_reason' => $reason])->save();
        $charge->delete();
    }

    private function amountText(TraderMoneyReceipt $receipt): string
    {
        $text = '৳'.number_format($receipt->grandTotal(), 2);
        if ($receipt->transport_cost) {
            $text .= sprintf(' (৳%s + ৳%s transport)', number_format((float) $receipt->amount, 2), number_format((float) $receipt->transport_cost, 2));
        }

        return $text;
    }

    /** Blank → null, so a cheque detail left out is stored as "not given". */
    private static function optional(mixed $value): ?string
    {
        $value = $value === null ? '' : trim((string) $value);

        return $value === '' ? null : $value;
    }

    /** "cheque 123456, Eastern Bank" — only the cheque details that were given. */
    private static function chequeText(TraderMoneyReceipt $receipt, bool $withBank = false): string
    {
        $text = 'cheque'.($receipt->cheque_no ? " {$receipt->cheque_no}" : '');

        return $withBank && $receipt->bank_name ? "{$text}, {$receipt->bank_name}" : $text;
    }

    private function paymentDescription(TraderMoneyReceipt $receipt): string
    {
        return "Money receipt {$receipt->receipt_no}"
            .($receipt->method === 'cheque' ? ' — '.self::chequeText($receipt, withBank: true) : ' — cash')
            .($receipt->transport_cost ? sprintf(' (incl. ৳%s transport)', number_format((float) $receipt->transport_cost, 2)) : '');
    }
}
