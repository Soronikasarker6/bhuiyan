import { describe, expect, it } from 'vitest'
import type { CustomerTransaction } from '@/types'
import { allocateCustomerCredit, customerBalance } from '@/utils/customerLedger'

/**
 * A Money Receipt with transport cost: its payment names its own transport
 * charge (`chargeTransactionId`), so the allocation settles that charge first
 * and only the receipt amount reaches the invoices. Must agree with
 * CustomerLedgerService::settlement() on the backend
 * (tests/Feature/ReceiptTransportAllocationTest.php covers the same cases).
 */

let seq = 0
const at = (date: string) => `${date}T00:00:${String(seq++).padStart(2, '0')}Z`

const sale = (id: string, date: string, debit: number): CustomerTransaction => ({
  id, customerId: 'c1', date, type: 'sale', reference: id, description: '', debit, credit: 0, createdAt: at(date),
})

/** A receipt as the backend writes it: the transport charge, then one payment of the Grand Total naming it. */
const receipt = (id: string, date: string, amount: number, transport = 0, chargeFirst = true): CustomerTransaction[] => {
  const charge: CustomerTransaction = {
    id: `${id}-charge`, customerId: 'c1', date, type: 'other', reference: `OTH-${id}`, description: 'Transport charge', debit: transport, credit: 0, createdAt: '',
  }
  const payment: CustomerTransaction = {
    id: `${id}-pay`, customerId: 'c1', date, type: 'payment', reference: `PAY-${id}`, description: '', debit: 0, credit: amount + transport, createdAt: '',
    ...(transport > 0 ? { chargeTransactionId: charge.id } : {}),
  }
  if (!transport) return [{ ...payment, createdAt: at(date) }]
  // The charge is written first on create; an edit that adds transport later writes it after the payment.
  return chargeFirst
    ? [{ ...charge, createdAt: at(date) }, { ...payment, createdAt: at(date) }]
    : [{ ...payment, createdAt: at(date) }, { ...charge, createdAt: at(date) }]
}

const paid = (rows: CustomerTransaction[], saleId: string) => allocateCustomerCredit(rows).paidBySale.get(saleId) ?? 0

describe('receipt transport allocation', () => {
  it('partial payment: 50,000 + 2,000 transport pays the invoice 50,000, not 52,000', () => {
    const rows = [sale('s1', '2026-02-01', 80_000), ...receipt('r1', '2026-02-10', 50_000, 2_000)]
    const s = allocateCustomerCredit(rows)

    expect(s.paidBySale.get('s1')).toBe(50_000)
    expect(s.unappliedCredit).toBe(0)
    expect(s.balance).toBe(30_000)
    expect(s.balance).toBe(customerBalance(rows))
  })

  it('full payment settles the invoice and the transport, nothing left over', () => {
    const rows = [sale('s1', '2026-02-01', 50_000), ...receipt('r1', '2026-02-10', 50_000, 2_000)]
    const s = allocateCustomerCredit(rows)

    expect(s.paidBySale.get('s1')).toBe(50_000)
    expect(s.balance).toBe(0)
    expect(s.unappliedCredit).toBe(0)
  })

  it('multiple invoices: the receipt amount goes oldest first, each receipt settling its own transport', () => {
    const rows = [
      sale('s1', '2026-02-01', 30_000),
      sale('s2', '2026-02-02', 40_000),
      sale('s3', '2026-02-03', 25_000),
      ...receipt('r1', '2026-02-10', 50_000, 2_000),
    ]
    expect(paid(rows, 's1')).toBe(30_000)
    expect(paid(rows, 's2')).toBe(20_000)
    expect(paid(rows, 's3')).toBe(0)

    const more = [...rows, ...receipt('r2', '2026-02-11', 30_000, 1_000)]
    const s = allocateCustomerCredit(more)
    expect(s.paidBySale.get('s2')).toBe(40_000)
    expect(s.paidBySale.get('s3')).toBe(10_000)
    expect(s.balance).toBe(15_000)
    expect(s.balance).toBe(customerBalance(more))
  })

  it('a charge written after its payment (transport added by an edit) is still settled first', () => {
    const rows = [sale('s1', '2026-02-01', 80_000), ...receipt('r1', '2026-02-10', 50_000, 2_000, false)]
    expect(paid(rows, 's1')).toBe(50_000)
    expect(allocateCustomerCredit(rows).balance).toBe(30_000)
  })

  it('a receipt before the sale: the transport is settled, 50,000 covers the invoice as advance', () => {
    const rows = [...receipt('r1', '2026-01-20', 50_000, 2_000), sale('s1', '2026-02-01', 80_000)]
    const s = allocateCustomerCredit(rows)
    expect(s.paidBySale.get('s1')).toBe(50_000)
    expect(s.advanceBySale.get('s1')).toBe(50_000)
    expect(s.balance).toBe(30_000)
  })

  it('receipts without transport allocate exactly as before', () => {
    const rows = [sale('s1', '2026-02-01', 30_000), sale('s2', '2026-02-02', 40_000), ...receipt('r1', '2026-02-10', 50_000)]
    expect(rows.some((t) => t.chargeTransactionId)).toBe(false)
    expect(paid(rows, 's1')).toBe(30_000)
    expect(paid(rows, 's2')).toBe(20_000)
  })

  it('a voided charge (transport cleared, receipt cancelled) leaves no earmark behind', () => {
    // Cleared: the charge row is gone (voided) — a stale link must not hold credit back.
    const [, payment] = receipt('r1', '2026-02-10', 50_000, 2_000)
    const rows = [sale('s1', '2026-02-01', 80_000), { ...payment!, credit: 50_000 }]
    expect(paid(rows, 's1')).toBe(50_000)

    // Cancelled: both rows voided — the invoice is back to unpaid.
    expect(paid([sale('s1', '2026-02-01', 80_000)], 's1')).toBe(0)
  })
})
