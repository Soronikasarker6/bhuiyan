<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;

/**
 * Money a Bhuiyan Traders customer handed over (cash or a cheque). It credits
 * the customer at once (`customer_transaction_id`) but reaches Cash & Bank
 * only when posted (`cashTransaction`). Never deleted — a withdrawn receipt
 * is `cancelled`, an unpaid cheque `bounced`. See TradersMoneyReceiptService.
 *
 * Optional `transport_cost` (Traders and Industry) the customer pays on top
 * of `amount`. It is charged to the customer as its own debit row
 * (`transportCharge`) and the payment credits the Grand Total, so the due
 * drops by `amount` only. Null on any receipt saved without one.
 */
class TraderMoneyReceipt extends Model
{
    use BelongsToCompany;

    protected $fillable = [
        'receipt_no', 'date', 'customer_id', 'description', 'amount', 'transport_cost', 'method',
        'bank_name', 'cheque_no', 'cheque_date', 'status', 'customer_transaction_id', 'transport_charge_transaction_id',
        'posted_account_id', 'posted_date', 'posted_by_user_id', 'status_reason', 'status_changed_by_user_id',
    ];

    protected function casts(): array
    {
        return [
            'date' => 'date:Y-m-d',
            'cheque_date' => 'date:Y-m-d',
            'posted_date' => 'date:Y-m-d',
            'amount' => 'float',
            'transport_cost' => 'float',
        ];
    }

    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class);
    }

    public function customerTransaction(): BelongsTo
    {
        return $this->belongsTo(CustomerTransaction::class);
    }

    /** Receipt amount plus transport cost — what the customer handed over, and what posting deposits. */
    public function grandTotal(): float
    {
        return round((float) $this->amount + (float) ($this->transport_cost ?? 0), 2);
    }

    /** The transport cost's debit on the customer's ledger, while the receipt carries one. */
    public function transportCharge(): BelongsTo
    {
        return $this->belongsTo(CustomerTransaction::class, 'transport_charge_transaction_id');
    }

    /** The one Cash & Bank row written when the receipt was posted. */
    public function cashTransaction(): HasOne
    {
        return $this->hasOne(Transaction::class, 'trader_money_receipt_id');
    }
}
