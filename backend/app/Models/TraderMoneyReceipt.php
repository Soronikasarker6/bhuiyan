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
 */
class TraderMoneyReceipt extends Model
{
    use BelongsToCompany;

    protected $fillable = [
        'receipt_no', 'date', 'customer_id', 'description', 'amount', 'method',
        'bank_name', 'cheque_no', 'cheque_date', 'status', 'customer_transaction_id',
        'posted_account_id', 'posted_date', 'posted_by_user_id', 'status_reason', 'status_changed_by_user_id',
    ];

    protected function casts(): array
    {
        return [
            'date' => 'date:Y-m-d',
            'cheque_date' => 'date:Y-m-d',
            'posted_date' => 'date:Y-m-d',
            'amount' => 'float',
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

    /** The one Cash & Bank row written when the receipt was posted. */
    public function cashTransaction(): HasOne
    {
        return $this->hasOne(Transaction::class, 'trader_money_receipt_id');
    }
}
