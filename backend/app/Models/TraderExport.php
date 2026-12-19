<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * A Bhuiyan Traders export invoice. Its customer-ledger debit and optional
 * "paid now" payment are customer_transactions rows linked by trader_export_id;
 * the paid amount is read from that payment, never stored twice.
 *
 * `transport_cost` is optional and recorded beside the sale only: it is not
 * part of `total`, the customer's due or any Cash & Bank entry.
 *
 * `stock_override_*` is set when an authorized user saved the invoice although
 * it took more than the available finished goods stock — with their reason
 * and the shortage they were shown (TradersExportService).
 */
class TraderExport extends Model
{
    use BelongsToCompany, SoftDeletes;

    protected $fillable = ['invoice_no', 'date', 'customer_id', 'nv_no', 'truck_no', 'total', 'transport_cost', 'notes', 'voided_by_user_id', 'void_reason',
        'stock_override_reason', 'stock_override_by_user_id', 'stock_override_at', 'stock_shortage'];

    protected $appends = ['paid_amount', 'paid_account_id'];

    protected function casts(): array
    {
        return ['date' => 'date:Y-m-d', 'total' => 'float', 'transport_cost' => 'float', 'stock_override_at' => 'datetime', 'stock_shortage' => 'array'];
    }

    public function items(): HasMany
    {
        return $this->hasMany(TraderExportItem::class);
    }

    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class);
    }

    public function ledgerEntries(): HasMany
    {
        return $this->hasMany(CustomerTransaction::class, 'trader_export_id');
    }

    public function payment(): ?CustomerTransaction
    {
        return $this->ledgerEntries->firstWhere('type', 'payment');
    }

    public function saleEntry(): ?CustomerTransaction
    {
        return $this->ledgerEntries->firstWhere('type', 'sale');
    }

    public function getPaidAmountAttribute(): float
    {
        return (float) ($this->payment()?->credit ?? 0);
    }

    public function getPaidAccountIdAttribute(): ?int
    {
        return $this->payment()?->linked_account_id;
    }
}
