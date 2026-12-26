<?php

namespace App\Models;

use App\Models\Concerns\BelongsToCompany;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * A Bhuiyan Traders export invoice. Its customer-ledger rows are
 * customer_transactions linked by trader_export_id: the product debit
 * (`sale`), the optional transportation debit (`other`) and the optional
 * "paid now" payment. The paid amount is read from that payment, never stored
 * twice.
 *
 * `total` is the product lines only. `transport_cost` is optional and charged
 * to the customer as its own debit — never part of `total` and never a Cash &
 * Bank entry.
 */
class TraderExport extends Model
{
    use BelongsToCompany, SoftDeletes;

    protected $fillable = ['invoice_no', 'date', 'customer_id', 'nv_no', 'truck_no', 'total', 'transport_cost', 'notes', 'voided_by_user_id', 'void_reason'];

    protected $appends = ['paid_amount', 'paid_account_id', 'transport_charged'];

    protected function casts(): array
    {
        return ['date' => 'date:Y-m-d', 'total' => 'float', 'transport_cost' => 'float'];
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

    /** The transportation debit on the customer's ledger, if the cost is charged. */
    public function transportEntry(): ?CustomerTransaction
    {
        return $this->ledgerEntries->firstWhere('type', 'other');
    }

    /**
     * True while the transportation cost is a debit on the customer's ledger.
     * An invoice saved before transportation was charged has a cost but no
     * debit until it is next saved.
     */
    public function getTransportChargedAttribute(): bool
    {
        return $this->transportEntry() !== null;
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
