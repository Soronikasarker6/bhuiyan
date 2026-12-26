import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Account, Customer, CustomerTransaction, Product, TraderExport, TraderExportItem, TraderMoneyReceipt } from '@/types'
import type { PrintPayload } from '@/features/reports/PrintSheet'

/**
 * Bhuiyan Traders — the detailed customer ledger dialog, opened from the
 * Customers page.
 *
 * The export invoice (with its product lines), its transportation cost,
 * paid-now payments, money receipts and receipt transport charges are
 * separate entries; every balance is the running debit − credit (positive =
 * due, negative = advance), as the backend calculates it.
 */

const customers: Customer[] = [
  { id: 'c1', name: 'Karim Builders', company: 'Karim & Sons', phone: '01700000000', openingBalance: 0, active: true, createdAt: '' },
  { id: 'c2', name: 'Rahim Traders', openingBalance: 0, active: true, createdAt: '' },
]
const products: Product[] = [{ id: 'p1', name: '3/4 Size Limestone', code: 'TR-34', unit: 'Ton', active: true, createdAt: '' }]
const accounts = [
  { id: 'a1', name: 'Cash', kind: 'cash', system: true, createdAt: '' },
  { id: 'a2', name: 'Sonali Bank', kind: 'bank', system: false, createdAt: '' },
] as Account[]

const state = {
  customers,
  products,
  accounts,
  customerTransactions: [] as CustomerTransaction[],
  exports: [] as TraderExport[],
  moneyReceipts: [] as TraderMoneyReceipt[],
  settings: { feetPerTon: 25, defaultUnit: 'ton', invoicePrefix: 'TRD', pdfFooterNote: 'Thank you' },
  profile: { name: 'BHUIYAN TRADERS' },
}
const mockPrint = vi.fn()
const mockDownload = vi.fn()

vi.mock('@/features/traders/TradersData', () => ({ useTradersData: () => ({ data: state, loading: false, save: vi.fn() }) }))
vi.mock('@/hooks/usePageHeader', () => ({ usePageHeader: () => {} }))
// A viewer: the Customers page shows no add, edit or remove buttons.
vi.mock('@/hooks/useAuth', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/hooks/useAuth')>()), usePermission: () => false }))
vi.mock('@/features/reports/PrintSheet', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/features/reports/PrintSheet')>()), usePrint: () => ({ print: mockPrint }) }))
vi.mock('@/utils/download', () => ({ downloadTextFile: (...args: unknown[]) => mockDownload(...args) }))

const { CustomerLedgerDialog } = await import('@/features/traders/CustomerLedgerDialog')
const { default: TradersCustomersPage } = await import('@/pages/traders/TradersCustomersPage')

beforeEach(() => {
  mockPrint.mockReset()
  mockDownload.mockReset()
})
afterEach(cleanup)

const tx = (over: Partial<CustomerTransaction>): CustomerTransaction =>
  ({ id: '1', customerId: 'c1', date: '2026-12-02', type: 'sale', reference: '', description: '', debit: 0, credit: 0, createdAt: '2026-12-02T10:00:00.000000Z', ...over }) as CustomerTransaction

/** 3 TON × ৳ 3 = ৳ 9 of products and ৳ 4 transportation. */
const invoice = (over: Partial<TraderExport> = {}): TraderExport => ({
  id: 'e1', invoiceNo: 'TRD-2026-003', date: '2026-12-02', customerId: 'c1', total: 9, transportCost: 4, transportCharged: true, paidAmount: 5, paidAccountId: 'a1', createdAt: '',
  items: [{ id: 'l1', productId: 'p1', unit: 'ton', ton: 3, feet: 75, tonEstimated: false, feetEstimated: true, feetPerTon: 25, rate: 3, lineTotal: 9 } as TraderExportItem],
  ...over,
})
const sale = tx({ id: '30', reference: 'TRD-2026-003', description: 'Export TRD-2026-003', debit: 9, traderExportId: 'e1' })
const transport = tx({ id: '31', type: 'other', reference: 'TRD-2026-003', description: 'Transportation Cost — TRD-2026-003', debit: 4, traderExportId: 'e1' })
const paidNow = tx({ id: '32', type: 'payment', reference: 'PAY-001', description: 'Paid with TRD-2026-003', credit: 5, traderExportId: 'e1', linkedAccountId: 'a1' })

const openLedger = (customer: Customer = customers[0]!) => render(<CustomerLedgerDialog customer={customer} onClose={() => {}} />)

/** The ledger table's body rows, as text. */
const ledgerRows = () => within(screen.getAllByRole('table').at(-1)!).getAllByRole('row').slice(1, -1).map((row) => row.textContent ?? '')

/** A summary card's text, found by its label (the label is the card's first paragraph). */
const card = (label: string) => screen.getAllByText(label).find((el) => el.tagName === 'P')?.closest('.rounded-xl')?.textContent ?? ''

const text = () => document.body.textContent ?? ''

describe('Traders customer ledger dialog', () => {
  it('shows the invoice with its product lines, its transportation cost and the paid-now payment separately: 9 → 13 → 8 due', () => {
    state.exports = [invoice()]
    state.moneyReceipts = []
    state.customerTransactions = [paidNow, transport, sale]
    openLedger()

    const rows = ledgerRows()
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatch(/TRD-2026-003Export invoiceExport TRD-2026-0033\/4 Size Limestone: 3 TON × ৳ 3\/TON = ৳ 9৳ 9৳ 9Due/)
    expect(rows[1]).toMatch(/Transportation costTransportation Cost — TRD-2026-003Charged separately, not part of the product total৳ 4৳ 13Due/)
    expect(rows[2]).toMatch(/TRD-2026-003PAY-001Paid nowPaid with TRD-2026-003Received into Cash৳ 5৳ 8Due/)

    expect(card('Total sales')).toMatch(/৳ 9.*1 invoice · products only/)
    expect(card('Transportation cost')).toMatch(/৳ 4.*On 1 invoice · not in sales/)
    expect(card('Total payments')).toMatch(/৳ 5.*Paid now ৳ 5/)
    expect(card('Current balance')).toMatch(/৳ 8Due/)
    expect(screen.getByTestId('balance-check').textContent).toBe('Balance check: Sales ৳ 9 + Transportation ৳ 4 − Payments ৳ 5 = ৳ 8 Due')
    expect(text()).toContain('Balance: ৳ 8 Due')
  })

  it('takes the transportation cost out of an existing advance', () => {
    state.exports = [invoice({ paidAmount: 0, paidAccountId: null })]
    state.moneyReceipts = []
    state.customerTransactions = [
      tx({ id: '1', date: '2026-12-01', type: 'payment', reference: 'PAY-001', description: 'Payment received', credit: 20 }),
      { ...sale, id: '2' },
      { ...transport, id: '3' },
    ]
    openLedger()

    expect(ledgerRows().map((r) => r.match(/৳ \d+(Due|Advance)$/)?.[0])).toEqual(['৳ 20Advance', '৳ 11Advance', '৳ 7Advance'])
    expect(card('Current balance')).toMatch(/৳ 7Advance.*Paid in advance/)
    expect(text()).toContain('Balance: ৳ 7 Advance')
  })

  it('shows a money receipt and its transport charge as separate entries, with how and where it was paid', () => {
    state.exports = []
    state.moneyReceipts = [{
      id: 'r1', receiptNo: 'MR-2026-004', date: '2026-12-05', customerId: 'c1', amount: 50, transportCost: 20, method: 'cheque', bankName: 'Sonali Bank', chequeNo: '123456',
      chequeDate: '2026-12-04', status: 'posted', customerTransactionId: '41', transportChargeTransactionId: '40', postedAccountId: 'a2', postedDate: '2026-12-06', createdAt: '',
    }]
    state.customerTransactions = [
      tx({ id: '1', type: 'sale', reference: 'TRD-2026-001', description: 'Export TRD-2026-001', debit: 100 }),
      tx({ id: '40', date: '2026-12-05', type: 'other', reference: 'OTH-001', description: 'Transport charge — money receipt MR-2026-004', debit: 20 }),
      tx({ id: '41', date: '2026-12-05', type: 'payment', reference: 'PAY-002', description: 'Money receipt MR-2026-004 — cheque 123456, Sonali Bank', credit: 70, method: 'cheque', linkedAccountId: 'a2' }),
    ]
    openLedger()

    const rows = ledgerRows()
    expect(rows[1]).toMatch(/MR-2026-004OTH-001Receipt transportTransport charge — money receipt MR-2026-004Covered by the same receipt’s payment \(receipt amount \+ transport\)৳ 20৳ 120Due/)
    expect(rows[2]).toMatch(/MR-2026-004PAY-002Money receiptMoney receipt MR-2026-004Cheque · Sonali Bank · Cheque no\. 123456 · Dated 4 Dec 2026Posted to Sonali Bank on 6 Dec 2026Receipt ৳ 50 \+ transport ৳ 20৳ 70৳ 50Due/)
    expect(card('Other charges')).toMatch(/৳ 20.*Receipt transport ৳ 20/)
    expect(card('Total payments')).toMatch(/৳ 70.*Receipts ৳ 70/)
    expect(card('Current balance')).toMatch(/৳ 50Due/)
  })

  it('an invoice without transportation shows no transportation entry', () => {
    state.exports = [invoice({ transportCost: null, transportCharged: false, paidAmount: 0, paidAccountId: null })]
    state.moneyReceipts = []
    state.customerTransactions = [sale]
    openLedger()

    expect(ledgerRows()).toHaveLength(1)
    expect(card('Transportation cost')).toMatch(/৳ 0.*None charged/)
    expect(card('Current balance')).toMatch(/৳ 9Due/)
  })

  it('lists only this customer’s entries', () => {
    state.exports = [invoice()]
    state.moneyReceipts = []
    state.customerTransactions = [sale, transport, paidNow, tx({ id: '99', customerId: 'c2', reference: 'TRD-2026-009', description: 'Export TRD-2026-009', debit: 1000 })]
    openLedger()

    expect(ledgerRows()).toHaveLength(3)
    expect(screen.queryByText(/TRD-2026-009/)).toBeNull()
    expect(card('Current balance')).toMatch(/৳ 8Due/)
  })

  it('a customer with no entries yet', () => {
    state.customerTransactions = []
    openLedger(customers[1])

    expect(screen.getByText('No entries yet')).toBeTruthy()
    expect(text()).toContain('Balance: ৳ 0')
  })

  it('prints and downloads the statement under the Traders name, for this customer', () => {
    state.exports = [invoice()]
    state.moneyReceipts = []
    state.customerTransactions = [sale, transport, paidNow]
    openLedger()

    fireEvent.click(screen.getByText('PDF'))
    const payload = mockPrint.mock.calls[0]![0] as PrintPayload
    expect(payload.title).toBe('Customer Ledger')
    expect(payload.brand?.name).toBe('BHUIYAN TRADERS')
    expect(payload.party?.name).toBe('Karim & Sons')
    expect(payload.rows.map((r) => [r.type, r.balance])).toEqual([['Export invoice', '৳ 9 Due'], ['Transportation cost', '৳ 13 Due'], ['Paid now', '৳ 8 Due']])
    expect(payload.footnote).toMatch(/Thank you$/)

    fireEvent.click(screen.getByText('CSV'))
    const [fileName, csv] = mockDownload.mock.calls[0]! as [string, string]
    expect(fileName).toMatch(/^bhuiyan-traders-ledger-karim-builders-\d{4}-\d{2}-\d{2}\.csv$/)
    expect(csv).toContain('"Customer","Karim Builders"')
    expect(csv).toContain('"Transportation cost"')
  })
})

describe('Traders customers page — the ledger opens in a dialog', () => {
  it('the ledger button opens that customer’s ledger over the Customers page, without leaving it', () => {
    state.exports = [invoice()]
    state.moneyReceipts = []
    state.customerTransactions = [sale, transport, paidNow]
    render(<MemoryRouter><TradersCustomersPage /></MemoryRouter>)

    // Closed: no ledger yet, only the customers list.
    expect(screen.queryByTestId('balance-check')).toBeNull()
    fireEvent.click(document.querySelector('[accessible-name="Ledger of Karim Builders"]')!)

    expect(document.querySelector('ui5-dialog')?.getAttribute('header-text')).toBe('Karim Builders — ledger')
    expect(screen.getByTestId('balance-check').textContent).toMatch(/= ৳ 8 Due$/)
    expect(ledgerRows()).toHaveLength(3)
    // Still on the Customers page underneath.
    expect(screen.getByText('Rahim Traders')).toBeTruthy()
  })
})
