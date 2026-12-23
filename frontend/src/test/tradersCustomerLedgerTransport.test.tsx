import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { Customer, CustomerTransaction, TraderExport } from '@/types'

/**
 * Bhuiyan Traders customer ledger — transport cost.
 *
 *  - A Money Receipt's transport is its own "Charge" debit and counts in the balance.
 *  - An export invoice's transport cost is shown on the invoice row as a note.
 *    It is recorded beside the sale, so it never changes the balance.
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

const exp = (over: Partial<TraderExport>): TraderExport =>
  ({ id: '6', invoiceNo: 'TRD-2026-003', date: '2026-12-01', customerId: '11', total: 9, paidAmount: 0, paidAccountId: null, items: [], createdAt: '', ...over }) as TraderExport

const text = () => document.body.textContent ?? ''

describe('Traders customer ledger — transport cost', () => {
  it('shows an invoice’s transport on its row and in the footer, without changing the balance', () => {
    state.exports = [exp({ transportCost: 4 })]
    state.customerTransactions = [tx({ id: '30', reference: 'TRD-2026-003', description: 'Export TRD-2026-003', debit: 9, traderExportId: '6' })]
    render(<CustomerLedgerDialog customer={customer} onClose={() => {}} />)

    expect(text()).toMatch(/Transport ৳ 4 \(not in balance\)/)
    expect(text()).toMatch(/Invoice transport: ৳ 4 \(not in balance\)/)
    // The balance is the invoice total only (৳9), never ৳13.
    expect(text()).toMatch(/Balance: ৳ 9 due/)
    expect(text()).not.toMatch(/৳ 13/)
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
    expect(text()).toContain('OTH-001')
    expect(text()).toMatch(/Balance: ৳ 50 due/)
    // No invoice transport here, so no footer note.
    expect(text()).not.toMatch(/Invoice transport/)
  })

  it('shows nothing extra for an invoice without transport, or for another customer’s export', () => {
    state.exports = [exp({ id: '6', transportCost: null }), exp({ id: '7', customerId: '99', transportCost: 50 })]
    state.customerTransactions = [tx({ id: '30', debit: 9, traderExportId: '6' })]
    render(<CustomerLedgerDialog customer={customer} onClose={() => {}} />)

    expect(text()).not.toMatch(/not in balance/)
    expect(text()).toMatch(/Balance: ৳ 9 due/)
  })
})
