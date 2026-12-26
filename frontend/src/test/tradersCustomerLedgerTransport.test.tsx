import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { Customer, CustomerTransaction, TraderExport } from '@/types'

/**
 * Bhuiyan Traders customer ledger — transport cost.
 *
 *  - An export's transport cost is its own "Transportation cost" debit row
 *    (same reference as the invoice) and counts in the balance.
 *  - A Money Receipt's transport is its own "Charge" debit and counts too.
 */

const state: { customerTransactions: CustomerTransaction[]; exports: TraderExport[] } = { customerTransactions: [], exports: [] }

vi.mock('@/features/traders/TradersData', () => ({
  useTradersData: () => ({ data: state }),
}))

const { CustomerLedgerDialog } = await import('@/features/traders/CustomerLedgerDialog')

afterEach(cleanup)

const customer = { id: '11', name: 'Rahim Traders' } as Customer

const tx = (over: Partial<CustomerTransaction>): CustomerTransaction =>
  ({ id: '1', customerId: '11', date: '2026-12-01', type: 'sale', reference: '', debit: 0, credit: 0, createdAt: '', ...over }) as CustomerTransaction

const text = () => document.body.textContent ?? ''

describe('Traders customer ledger — transport cost', () => {
  it('shows an export’s transport as its own debit row, and the customer owes products + transport', () => {
    state.exports = []
    state.customerTransactions = [
      tx({ id: '30', reference: 'TRD-2026-003', description: 'Export TRD-2026-003', debit: 9, traderExportId: '6' }),
      tx({ id: '31', type: 'other', reference: 'TRD-2026-003', description: 'Transportation Cost — TRD-2026-003', debit: 4, traderExportId: '6' }),
    ]
    render(<CustomerLedgerDialog customer={customer} onClose={() => {}} />)

    expect(text()).toContain('Transportation cost')
    expect(text()).toContain('Transportation Cost — TRD-2026-003')
    expect(text()).toMatch(/Balance: ৳ 13 due/)
    expect(text()).not.toMatch(/not in balance/)
  })

  it('takes the transport out of an existing advance', () => {
    state.exports = []
    state.customerTransactions = [
      tx({ id: '1', type: 'payment', reference: 'PAY-001', credit: 20 }),
      tx({ id: '2', date: '2026-12-02', reference: 'TRD-2026-003', debit: 9, traderExportId: '6' }),
      tx({ id: '3', date: '2026-12-02', type: 'other', reference: 'TRD-2026-003', description: 'Transportation Cost — TRD-2026-003', debit: 4, traderExportId: '6' }),
    ]
    render(<CustomerLedgerDialog customer={customer} onClose={() => {}} />)

    expect(text()).toMatch(/Balance: ৳ 7 advance/)
  })

  it('keeps a Money Receipt’s transport as a Charge row that counts in the balance', () => {
    state.exports = []
    state.customerTransactions = [
      tx({ id: '1', type: 'sale', reference: 'TRD-2026-001', debit: 100 }),
      tx({ id: '2', date: '2026-12-02', type: 'other', reference: 'OTH-001', description: 'Transport — MR-2026-004', debit: 20 }),
      tx({ id: '3', date: '2026-12-02', type: 'payment', reference: 'MR-2026-004', credit: 70 }),
    ]
    render(<CustomerLedgerDialog customer={customer} onClose={() => {}} />)

    expect(text()).toContain('Charge')
    expect(text()).not.toContain('Transportation cost')
    expect(text()).toMatch(/Balance: ৳ 50 due/)
  })

  it('shows nothing extra for an invoice without transport', () => {
    state.exports = []
    state.customerTransactions = [tx({ id: '30', debit: 9, traderExportId: '6' })]
    render(<CustomerLedgerDialog customer={customer} onClose={() => {}} />)

    expect(text()).not.toContain('Transportation cost')
    expect(text()).toMatch(/Balance: ৳ 9 due/)
  })
})
