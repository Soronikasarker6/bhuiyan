<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\Customer;
use App\Models\CustomerTransaction;
use App\Models\MeshSize;
use App\Models\Product;
use App\Models\ProductionEntry;
use App\Models\TraderMoneyReceipt;
use App\Models\Transaction;
use App\Models\User;
use App\Services\CustomerLedgerService;
use App\Support\Company;
use App\Support\CompanyContext;
use Database\Seeders\PermissionSeeder;
use Database\Seeders\RoleSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\ActsInEachBusiness;
use Tests\TestCase;

/**
 * A Money Receipt with transport: its payment settles its own transport
 * charge first, and only the receipt amount is applied to invoices.
 *
 *   Receipt 50,000 + transport 2,000 = 52,000 credited
 *   → transport charge 2,000 settled, invoices paid 50,000 (never 52,000).
 *
 * Attribution only: balances, ledger rows and Cash & Bank are unchanged.
 */
class ReceiptTransportAllocationTest extends TestCase
{
    use RefreshDatabase, ActsInEachBusiness;

    private Product $product;

    private MeshSize $mesh;

    private Customer $customer;

    private Account $bank;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(PermissionSeeder::class);
        $this->seed(RoleSeeder::class);

        Account::create(['name' => 'Cash', 'kind' => 'cash', 'system' => true]);
        $this->bank = Account::create(['name' => 'Industry Bank', 'kind' => 'bank']);
        $this->product = Product::factory()->create();
        $this->mesh = MeshSize::factory()->create(['bag_kg' => 50]);
        $this->customer = Customer::factory()->create();
        ProductionEntry::create(['date' => '2026-01-01', 'product_id' => $this->product->id, 'mesh_id' => $this->mesh->id, 'bags' => 5000]);

        $user = User::factory()->create();
        $user->assignRole('Admin');
        Sanctum::actingAs($user, ['*']);
    }

    /** 100 bags × 50 kg = 5 Ton; amount = 5 × rate. */
    private function sale(float $amount, string $date = '2026-02-01', array $over = []): int
    {
        return $this->postJson('/api/sales', array_merge([
            'date' => $date, 'customer_id' => $this->customer->id, 'transport_cost' => 1500,
            'items' => [['product_id' => $this->product->id, 'mesh_size_id' => $this->mesh->id, 'bags' => 100, 'rate_per_ton' => $amount / 5]],
        ], $over))->assertCreated()->json('id');
    }

    private function receipt(float $amount, ?float $transport, string $date = '2026-02-10', array $over = []): array
    {
        return $this->postJson('/api/money-receipts', array_merge([
            'date' => $date, 'customer_id' => $this->customer->id, 'amount' => $amount, 'method' => 'cash',
        ], $transport === null ? [] : ['transport_cost' => $transport], $over))->assertCreated()->json();
    }

    /** What the Sales screen shows for an invoice: [paid, due, status]. */
    private function invoice(int $saleId): array
    {
        $s = $this->getJson("/api/sales/{$saleId}")->assertOk()->json();

        return [(float) $s['amount_paid'], (float) $s['amount_due'], $s['status']];
    }

    private function balance(): float
    {
        return round((float) CustomerTransaction::where('customer_id', $this->customer->id)->sum('debit')
            - (float) CustomerTransaction::where('customer_id', $this->customer->id)->sum('credit'), 2);
    }

    private function unappliedCredit(): float
    {
        return app(CustomerLedgerService::class)->settlement($this->customer->id)['unapplied_credit'];
    }

    // ------------------------------------------------------------ partial / full

    public function test_partial_payment_applies_the_receipt_amount_not_the_grand_total(): void
    {
        $sale = $this->sale(80000);
        $r = $this->receipt(50000, 2000);

        // The payment names its own charge.
        $payment = CustomerTransaction::findOrFail($r['customer_transaction_id']);
        $this->assertSame($r['transport_charge_transaction_id'], $payment->charge_transaction_id);

        $this->assertSame([50000.0, 30000.0, 'partial'], $this->invoice($sale));
        $this->assertSame(30000.0, $this->balance());
        $this->assertSame(0.0, $this->unappliedCredit());

        // Posting changes nothing about the allocation; one Cash In of the Grand Total.
        $this->postJson("/api/money-receipts/{$r['id']}/post", ['account_id' => $this->bank->id, 'date' => '2026-02-10'])->assertOk();
        $this->assertSame([50000.0, 30000.0, 'partial'], $this->invoice($sale));
        $this->assertSame(52000.0, (float) Transaction::where('trader_money_receipt_id', $r['id'])->sole()->amount);
        $this->assertSame(30000.0, $this->balance());
    }

    public function test_full_payment_settles_both_the_invoice_and_the_transport(): void
    {
        $sale = $this->sale(50000);
        $this->receipt(50000, 2000);

        $this->assertSame([50000.0, 0.0, 'paid'], $this->invoice($sale));
        $this->assertSame(0.0, $this->balance());
        $this->assertSame(0.0, $this->unappliedCredit());
    }

    public function test_overpayment_beyond_the_invoices_is_advance_after_the_transport(): void
    {
        $sale = $this->sale(40000);
        $this->receipt(50000, 2000);

        $this->assertSame([40000.0, 0.0, 'paid'], $this->invoice($sale));
        $this->assertSame(-10000.0, $this->balance());
        $this->assertSame(10000.0, $this->unappliedCredit());
    }

    public function test_receipt_recorded_before_the_sale_still_settles_its_transport_first(): void
    {
        $this->receipt(50000, 2000, '2026-01-20');
        $sale = $this->sale(80000);

        // 50,000 of credit in hand covers the invoice; the 2,000 settled the transport.
        [$paid, $due] = $this->invoice($sale);
        $this->assertSame(50000.0, $paid);
        $this->assertSame(30000.0, $due);
        $this->assertSame(30000.0, $this->balance());
    }

    // ------------------------------------------------------------ multiple invoices

    public function test_remaining_amount_goes_to_the_oldest_invoices_first(): void
    {
        $first = $this->sale(30000, '2026-02-01');
        $second = $this->sale(40000, '2026-02-02');
        $third = $this->sale(25000, '2026-02-03');

        $this->receipt(50000, 2000);
        $this->assertSame([30000.0, 0.0, 'paid'], $this->invoice($first));
        $this->assertSame([20000.0, 20000.0, 'partial'], $this->invoice($second));
        $this->assertSame([0.0, 25000.0, 'due'], $this->invoice($third));
        $this->assertSame(45000.0, $this->balance());

        // A second receipt with its own transport: again only its amount reaches invoices.
        $this->receipt(30000, 1000, '2026-02-11');
        $this->assertSame([40000.0, 0.0, 'paid'], $this->invoice($second));
        $this->assertSame([10000.0, 15000.0, 'partial'], $this->invoice($third));
        $this->assertSame(15000.0, $this->balance());
        $this->assertSame(0.0, $this->unappliedCredit());
    }

    // ------------------------------------------------------------ without transport

    public function test_receipts_without_transport_allocate_exactly_as_before(): void
    {
        $first = $this->sale(30000, '2026-02-01');
        $second = $this->sale(40000, '2026-02-02');
        $r = $this->receipt(50000, null);

        $this->assertNull(CustomerTransaction::findOrFail($r['customer_transaction_id'])->charge_transaction_id);
        $this->assertSame([30000.0, 0.0, 'paid'], $this->invoice($first));
        $this->assertSame([20000.0, 20000.0, 'partial'], $this->invoice($second));
        $this->assertSame(20000.0, $this->balance());
    }

    // ------------------------------------------------------------ editing

    public function test_editing_keeps_the_allocation_on_the_receipt_amount(): void
    {
        $sale = $this->sale(80000);
        $id = $this->receipt(50000, null)['id'];
        $edit = ['date' => '2026-02-10', 'amount' => 50000, 'method' => 'cash'];
        $payment = fn () => CustomerTransaction::findOrFail(TraderMoneyReceipt::findOrFail($id)->customer_transaction_id);

        // Transport added later (its charge is written after the payment): still 50,000 to the invoice.
        $this->putJson("/api/money-receipts/{$id}", $edit + ['transport_cost' => 2000])->assertOk();
        $this->assertNotNull($payment()->charge_transaction_id);
        $this->assertSame([50000.0, 30000.0, 'partial'], $this->invoice($sale));

        // Transport changed: the invoice is untouched.
        $this->putJson("/api/money-receipts/{$id}", $edit + ['transport_cost' => 3500.5])->assertOk();
        $this->assertSame([50000.0, 30000.0, 'partial'], $this->invoice($sale));

        // Receipt amount changed: the invoice follows the amount.
        $this->putJson("/api/money-receipts/{$id}", array_merge($edit, ['amount' => 60000, 'transport_cost' => 3500.5]))->assertOk();
        $this->assertSame([60000.0, 20000.0, 'partial'], $this->invoice($sale));
        $this->assertSame(20000.0, $this->balance());

        // Transport cleared: the link goes with the charge; still 60,000 to the invoice.
        $this->putJson("/api/money-receipts/{$id}", array_merge($edit, ['amount' => 60000, 'transport_cost' => null]))->assertOk();
        $this->assertNull($payment()->charge_transaction_id);
        $this->assertSame([60000.0, 20000.0, 'partial'], $this->invoice($sale));
        $this->assertSame(20000.0, $this->balance());
        $this->assertSame(0.0, $this->unappliedCredit());
    }

    // ------------------------------------------------------------ cancel / bounce

    public function test_cancelling_returns_the_invoice_to_due(): void
    {
        $sale = $this->sale(80000);
        $r = $this->receipt(50000, 2000);
        $this->assertSame([50000.0, 30000.0, 'partial'], $this->invoice($sale));

        $this->postJson("/api/money-receipts/{$r['id']}/cancel", ['reason' => 'Entered twice'])->assertOk();
        $this->assertSame([0.0, 80000.0, 'due'], $this->invoice($sale));
        $this->assertSame(80000.0, $this->balance());
    }

    public function test_a_bounced_posted_cheque_returns_the_invoice_to_due_and_removes_the_cash_in(): void
    {
        $sale = $this->sale(50000);
        $r = $this->receipt(50000, 2000, '2026-02-10', ['method' => 'cheque', 'bank_name' => 'Eastern Bank', 'cheque_no' => 'CHQ-1', 'cheque_date' => '2026-02-10']);
        $this->postJson("/api/money-receipts/{$r['id']}/post", ['account_id' => $this->bank->id, 'date' => '2026-02-11'])->assertOk();
        $this->assertSame([50000.0, 0.0, 'paid'], $this->invoice($sale));

        $this->postJson("/api/money-receipts/{$r['id']}/bounce", ['reason' => 'Insufficient funds'])->assertOk();
        $this->assertSame([0.0, 50000.0, 'due'], $this->invoice($sale));
        $this->assertSame(50000.0, $this->balance());
        $this->assertSame(0, Transaction::where('trader_money_receipt_id', $r['id'])->count());
    }

    // ------------------------------------------------------------ Bhuiyan Traders

    public function test_traders_allocation_also_settles_the_transport_first(): void
    {
        [$customer, $invoiceRow] = app(CompanyContext::class)->run(Company::TRADERS, function () {
            $c = Customer::create(['name' => 'Karim Builders']);
            $sale = CustomerTransaction::create([
                'customer_id' => $c->id, 'date' => '2026-02-01', 'type' => 'sale',
                'reference' => 'EXP-2026-001', 'debit' => 80000, 'credit' => 0,
            ]);

            return [$c, $sale];
        });

        $this->postJson('/api/traders/money-receipts', [
            'date' => '2026-02-10', 'customer_id' => $customer->id, 'amount' => 50000, 'transport_cost' => 2000, 'method' => 'cash',
        ])->assertCreated();

        $settlement = app(CompanyContext::class)->run(Company::TRADERS, fn () => app(CustomerLedgerService::class)->settlement($customer->id));
        $this->assertSame(50000.0, $settlement['paid_by_sale'][$invoiceRow->id]);
        $this->assertSame(30000.0, $settlement['balance']);
        $this->assertSame(0.0, $settlement['unapplied_credit']);
    }
}
