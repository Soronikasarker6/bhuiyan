import { describe, expect, it } from 'vitest'
import type { CustomerTransaction } from '@/types'
import {
  buildCustomerLedgerRows,
  buildCustomerLedgerStatementRows,
  statementTotals,
  customerBalance,
  customerLedgerMovement,
  customerTotals,
  filterCustomerTransactions,
  openingBalanceTotal,
} from '@/utils/customerLedger'

/**
 * The Customer Ledger page's summary cards.
 *
 * "Total out (sales)" counts invoice debits only. A Money Receipt's transport
 * charge (type `other`) — and any other non-sale debit — goes on its own
 * "Other charges" card. Nothing about the balance changes: every row keeps
 * its debit, and Opening + Sales + Other charges − Payments = Closing.
 */

type RowInput = Pick<CustomerTransaction, 'id' | 'type' | 'date'> & Partial<Pick<CustomerTransaction, 'debit' | 'credit' | 'description' | 'createdAt'>>

const row = (over: RowInput): CustomerTransaction => ({
  customerId: 'c1',
  reference: `REF-${over.id}`,
  description: '',
  debit: 0,
  credit: 0,
  createdAt: `${over.date}T00:00:00Z`,
  ...over,
})

// Opening due 12,000; a 70,000 sale; a receipt of 50,000 + 2,000 transport
// (charge debit 2,000, payment credit 52,000).
const ledger: CustomerTransaction[] = [
  row({ id: 'o1', type: 'opening_balance', date: '2026-12-01', debit: 12_000 }),
  row({ id: 's1', type: 'sale', date: '2026-12-05', debit: 70_000 }),
  row({ id: 'x1', type: 'other', date: '2026-12-10', debit: 2_000, description: 'Transport charge — money receipt MR-2026-001' }),
  // Written just after its transport charge, as the receipt service does.
  row({ id: 'p1', type: 'payment', date: '2026-12-10', credit: 52_000, createdAt: '2026-12-10T00:00:01Z' }),
]

describe('customer ledger movement', () => {
  it('counts only sale debits as sales and keeps transport as an other charge', () => {
    const m = customerLedgerMovement(ledger)

    expect(m.sales).toBe(70_000)
    expect(m.transport).toBe(2_000)
    expect(m.opening).toBe(12_000)
    expect(m.otherCharges).toBe(14_000)
    expect(m.debit).toBe(84_000)
    expect(m.credit).toBe(52_000)
    expect(m.sales + m.otherCharges).toBe(m.debit)
  })

  it('leaves the balance, due and running balance exactly as before', () => {
    const m = customerLedgerMovement(ledger)

    // Due = 12,000 + 70,000 + 2,000 − 52,000: the receipt reduced it by 50,000.
    expect(customerBalance(ledger)).toBe(32_000)
    expect(m.debit - m.credit).toBe(32_000)
    expect(customerTotals(ledger).totalDue).toBe(32_000)
    // Sales totals already excluded the charge; that hasn't changed.
    expect(customerTotals(ledger).totalSales).toBe(70_000)

    // The charge stays in the ledger with its debit, and the running balance includes it.
    const rows = buildCustomerLedgerRows(ledger)
    const charge = rows.find((r) => r.id === 'x1')!
    expect(charge.debit).toBe(2_000)
    expect(rows[0].balance).toBe(32_000)
  })

  it('reconciles within a date range: opening + sales + other charges − payments = closing', () => {
    const from = '2026-12-06'
    const scoped = filterCustomerTransactions(ledger, { customerId: 'c1', from })
    const m = customerLedgerMovement(scoped)
    const opening = openingBalanceTotal(ledger, from, 'c1')

    expect(opening).toBe(82_000)
    expect(m.sales).toBe(0)
    expect(m.otherCharges).toBe(2_000)
    expect(opening + m.sales + m.otherCharges - m.credit).toBe(customerBalance(ledger))
  })

  it('has no other charges for a ledger of sales and payments only', () => {
    const m = customerLedgerMovement(ledger.filter((t) => t.type === 'sale' || t.type === 'payment'))
    expect(m.otherCharges).toBe(0)
    expect(m.sales).toBe(m.debit)
  })
})

describe('customer statement (CSV/PDF export)', () => {
  it('bills the transport charge as a Total row, so the statement reconciles with the real due', () => {
    // Statements are built from the invoices (none here) and the ledger rows.
    const noOpening = ledger.filter((t) => t.type !== 'opening_balance' && t.type !== 'sale')
    const rows = buildCustomerLedgerStatementRows([], noOpening, () => 'Karim Builders')

    const charge = rows.find((r) => r.id === 'x1')!
    expect(charge.amount).toBe(2_000)
    expect(charge.credit).toBeUndefined()
    expect(charge.detail).toContain('Transport charge')
    // Charge before the payment on the same day.
    expect(rows.map((r) => r.id)).toEqual(['x1', 'p1'])

    const { totalAmount, totalCredit } = statementTotals(rows)
    expect(totalAmount).toBe(2_000)
    expect(totalCredit).toBe(52_000)
    // Receipt of 50,000 + 2,000 transport: the customer is 50,000 better off, not 52,000.
    expect(totalAmount - totalCredit).toBe(customerBalance(noOpening))
    expect(totalAmount - totalCredit).toBe(-50_000)
  })

  it('is unchanged for ledgers without other charges', () => {
    const plain = ledger.filter((t) => t.type === 'payment')
    const rows = buildCustomerLedgerStatementRows([], plain, () => 'Karim Builders')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ invoice: 'CASH/BANK', detail: 'PAYMENT', credit: 52_000 })
  })
})

