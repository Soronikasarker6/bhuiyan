import { describe, expect, it } from 'vitest'
import type { Account, Customer, CustomerTransaction, Product, TraderExport, TraderExportItem, TraderMoneyReceipt } from '@/types'
import {
  balanceCheckTerms,
  balanceLabel,
  buildTradersLedger,
  filterTradersLedger,
  ledgerMoneyFormat,
  summarizeTradersLedger,
  tradersLedgerStatement,
  type TradersLedgerSources,
} from '@/utils/tradersCustomerLedger'

/**
 * Bhuiyan Traders — the detailed customer ledger's calculations.
 *
 * Every amount, running balance, due and advance must match the backend's
 * CustomerLedgerService: date → recorded time → id order, running balance of
 * debit − credit, total sales = sale debits − sale-reversal credits, total
 * payments = payment credits. Classification only names rows.
 */

const products: Product[] = [{ id: 'p1', name: '3/4 Size Limestone', code: 'TR-34', unit: 'Ton', active: true, createdAt: '' }]
const accounts: Account[] = [
  { id: 'a1', name: 'Cash', kind: 'cash', system: true, createdAt: '' } as Account,
  { id: 'a2', name: 'Sonali Bank', kind: 'bank', system: false, createdAt: '' } as Account,
]

const tx = (over: Partial<CustomerTransaction>): CustomerTransaction =>
  ({ id: '1', customerId: 'c1', date: '2026-12-02', type: 'sale', reference: '', description: '', debit: 0, credit: 0, createdAt: '2026-12-02T10:00:00.000000Z', ...over }) as CustomerTransaction

/** 3 TON × ৳ 3 = ৳ 9 of products, ৳ 4 transportation, ৳ 5 paid now into Cash. */
const invoice: TraderExport = {
  id: 'e1', invoiceNo: 'TRD-2026-003', date: '2026-12-02', customerId: 'c1', nvNo: 'NV-12', truckNo: 'DHA-11', total: 9, transportCost: 4, transportCharged: true,
  paidAmount: 5, paidAccountId: 'a1', createdAt: '',
  items: [{ id: 'l1', productId: 'p1', unit: 'ton', ton: 3, feet: 75, tonEstimated: false, feetEstimated: true, feetPerTon: 25, rate: 3, lineTotal: 9 } as TraderExportItem],
}
const exampleRows = [
  tx({ id: '30', reference: 'TRD-2026-003', description: 'Export TRD-2026-003', debit: 9, traderExportId: 'e1' }),
  tx({ id: '31', type: 'other', reference: 'TRD-2026-003', description: 'Transportation Cost — TRD-2026-003', debit: 4, traderExportId: 'e1' }),
  tx({ id: '32', type: 'payment', reference: 'PAY-001', description: 'Paid with TRD-2026-003', credit: 5, traderExportId: 'e1', linkedAccountId: 'a1' }),
]

/** A posted cheque receipt of ৳ 50 with ৳ 20 transport: one ৳ 20 charge, one ৳ 70 payment. */
const receipt: TraderMoneyReceipt = {
  id: 'r1', receiptNo: 'MR-2026-004', date: '2026-12-05', customerId: 'c1', amount: 50, transportCost: 20, method: 'cheque', bankName: 'Sonali Bank', chequeNo: '123456',
  chequeDate: '2026-12-04', status: 'posted', customerTransactionId: '41', transportChargeTransactionId: '40', postedAccountId: 'a2', postedDate: '2026-12-06', createdAt: '',
}
const receiptRows = [
  tx({ id: '40', date: '2026-12-05', type: 'other', reference: 'OTH-001', description: 'Transport charge — money receipt MR-2026-004', debit: 20 }),
  tx({ id: '41', date: '2026-12-05', type: 'payment', reference: 'PAY-002', description: 'Money receipt MR-2026-004 — cheque 123456, Sonali Bank', credit: 70, method: 'cheque', linkedAccountId: 'a2', chargeTransactionId: '40' }),
]

const sources = (over: Partial<TradersLedgerSources>): TradersLedgerSources => ({ transactions: [], exports: [invoice], moneyReceipts: [receipt], accounts, products, ...over })

describe('Traders customer ledger — categories and running balance', () => {
  it('shows the export invoice, its transportation cost and the paid-now payment as separate entries: 9 → 13 → 8 due', () => {
    const rows = buildTradersLedger('c1', sources({ transactions: exampleRows }))

    expect(rows.map((r) => [r.kind, r.typeLabel, r.documentNo, r.debit, r.credit, r.balance])).toEqual([
      ['invoice', 'Export invoice', 'TRD-2026-003', 9, 0, 9],
      ['transport', 'Transportation cost', 'TRD-2026-003', 4, 0, 13],
      ['paid_now', 'Paid now', 'TRD-2026-003', 0, 5, 8],
    ])
    // Product lines with quantity and rate, from the invoice as it stands now.
    expect(rows[0]!.details).toEqual(['3/4 Size Limestone: 3 TON × ৳ 3/TON = ৳ 9', 'NV NV-12 · Truck DHA-11'])
    expect(rows[1]!.details).toEqual(['Charged separately, not part of the product total'])
    expect(rows[2]!.ledgerReference).toBe('PAY-001')
    expect(rows[2]!.details).toEqual(['Received into Cash'])
    expect(balanceLabel(rows[2]!.balance)).toBe('৳ 8 Due')
  })

  it('shows a money receipt and its transport charge separately, with cheque and posting details', () => {
    const rows = buildTradersLedger('c1', sources({ transactions: [...exampleRows, ...receiptRows] }))
    const [charge, payment] = rows.slice(3)

    expect(charge).toMatchObject({ kind: 'receipt_transport', typeLabel: 'Receipt transport', documentNo: 'MR-2026-004', ledgerReference: 'OTH-001', debit: 20, balance: 28 })
    expect(charge!.details).toEqual(['Covered by the same receipt’s payment (receipt amount + transport)'])
    expect(payment).toMatchObject({ kind: 'receipt', typeLabel: 'Money receipt', documentNo: 'MR-2026-004', ledgerReference: 'PAY-002', credit: 70, balance: -42 })
    expect(payment!.details).toEqual([
      'Cheque · Sonali Bank · Cheque no. 123456 · Dated 4 Dec 2026',
      'Posted to Sonali Bank on 6 Dec 2026',
      'Receipt ৳ 50 + transport ৳ 20',
    ])
    expect(payment!.description).toBe('Money receipt MR-2026-004')
    expect(balanceLabel(payment!.balance)).toBe('৳ 42 Advance')
  })

  it('names a pending cash receipt as not yet in Cash/Bank', () => {
    const pending = { ...receipt, method: 'cash' as const, bankName: null, chequeNo: null, chequeDate: null, status: 'pending' as const, transportCost: null, transportChargeTransactionId: null, postedAccountId: null, postedDate: null }
    const rows = buildTradersLedger('c1', sources({ moneyReceipts: [pending], transactions: [tx({ id: '41', type: 'payment', reference: 'PAY-002', credit: 50, method: 'cash' })] }))

    expect(rows[0]!.kind).toBe('receipt')
    expect(rows[0]!.details).toEqual(['Cash', 'Pending deposit, not yet in Cash/Bank'])
  })

  it('shows opening balances, other payments and other adjustments as their own entries', () => {
    const rows = buildTradersLedger('c1', sources({
      transactions: [
        tx({ id: '1', date: '2026-11-01', type: 'opening_balance', reference: 'OPN-001', description: 'Opening balance (due) — old book', debit: 50 }),
        tx({ id: '2', date: '2026-11-02', type: 'payment', reference: 'PAY-003', description: 'Payment received', credit: 30, method: 'bank_transfer', linkedAccountId: 'a2' }),
        tx({ id: '3', date: '2026-11-03', type: 'other', reference: 'OTH-002', description: 'Bank charge', debit: 2 }),
        tx({ id: '4', date: '2026-11-04', type: 'refund', reference: 'REF-001', description: 'Refund', debit: 3 }),
      ],
    }))

    expect(rows.map((r) => [r.kind, r.typeLabel, r.documentNo, r.balance])).toEqual([
      ['opening', 'Opening balance', 'OPN-001', 50],
      ['payment', 'Payment', 'PAY-003', 20],
      ['adjustment', 'Other charge', 'OTH-002', 22],
      ['adjustment', 'Refund', 'REF-001', 25],
    ])
    expect(rows[1]!.details).toEqual(['Bank transfer · Received into Sonali Bank'])
  })

  it('orders entries like the backend — date, then recorded time, then numeric id — whatever order they arrive in', () => {
    const rows = buildTradersLedger('c1', sources({
      exports: [],
      transactions: [
        tx({ id: '10', date: '2026-12-02', createdAt: '2026-12-02T09:00:00.000000Z', type: 'payment', reference: 'PAY-010', credit: 1 }),
        tx({ id: '9', date: '2026-12-02', createdAt: '2026-12-02T09:00:00.000000Z', reference: 'TRD-9', debit: 10 }),
        tx({ id: '8', date: '2026-12-02', createdAt: '2026-12-02T11:00:00.000000Z', type: 'payment', reference: 'PAY-008', credit: 2 }),
        tx({ id: '20', date: '2026-12-01', createdAt: '2026-12-03T00:00:00.000000Z', reference: 'TRD-20', debit: 5 }),
      ],
    }))

    // id 9 before id 10 (numeric, not text, order); the later-recorded id 8 after both.
    expect(rows.map((r) => r.id)).toEqual(['20', '9', '10', '8'])
    expect(rows.map((r) => r.balance)).toEqual([5, 15, 14, 12])
  })

  it('uses only this customer’s rows', () => {
    const rows = buildTradersLedger('c1', sources({ transactions: [...exampleRows, tx({ id: '99', customerId: 'c2', reference: 'TRD-2026-009', debit: 1000 })] }))

    expect(rows).toHaveLength(3)
    expect(rows.at(-1)!.balance).toBe(8)
  })

  it('a cancelled invoice or receipt is not on the ledger: its voided rows are never sent, and the cancelled receipt names no row', () => {
    const cancelled = { ...receipt, status: 'cancelled' as const }
    // After cancelling the receipt only the invoice rows are live.
    const rows = buildTradersLedger('c1', sources({ moneyReceipts: [cancelled], transactions: exampleRows }))

    expect(rows.map((r) => r.kind)).toEqual(['invoice', 'transport', 'paid_now'])
    expect(rows.at(-1)!.balance).toBe(8)
  })

  it('an edited invoice is one invoice row and one transport row with the saved amounts', () => {
    const edited = { ...invoice, total: 12, transportCost: 6, items: [{ ...invoice.items[0]!, ton: 4, rate: 3, lineTotal: 12 }] }
    const rows = buildTradersLedger('c1', sources({
      exports: [edited],
      transactions: [
        tx({ id: '30', reference: 'TRD-2026-003', description: 'Export TRD-2026-003', debit: 12, traderExportId: 'e1' }),
        tx({ id: '31', type: 'other', reference: 'TRD-2026-003', description: 'Transportation Cost — TRD-2026-003', debit: 6, traderExportId: 'e1' }),
      ],
    }))

    expect(rows.map((r) => [r.kind, r.debit, r.balance])).toEqual([['invoice', 12, 12], ['transport', 6, 18]])
    expect(rows[0]!.details[0]).toBe('3/4 Size Limestone: 4 TON × ৳ 3/TON = ৳ 12')
  })
})

describe('Traders customer ledger — summary', () => {
  const mixed = [
    tx({ id: '1', date: '2026-11-01', type: 'opening_balance', reference: 'OPN-001', credit: 30 }),
    ...exampleRows,
    ...receiptRows,
    tx({ id: '50', date: '2026-12-07', reference: 'TRD-2026-005', debit: 100 }),
    tx({ id: '51', date: '2026-12-08', type: 'sale_reversal', reference: 'REV-001', credit: 40 }),
    tx({ id: '52', date: '2026-12-09', type: 'other', reference: 'OTH-003', debit: 2.5 }),
    tx({ id: '53', date: '2026-12-10', type: 'payment', reference: 'PAY-004', credit: 10.25 }),
  ]

  it('matches the backend’s totals: sales net of reversals, transport kept out of sales, payments = payment credits', () => {
    const rows = buildTradersLedger('c1', sources({ transactions: mixed }))
    const s = summarizeTradersLedger(rows)

    // CustomerLedgerService::totals, computed the backend's way.
    const backendSales = mixed.filter((t) => t.type === 'sale').reduce((n, t) => n + t.debit, 0) - mixed.filter((t) => t.type === 'sale_reversal').reduce((n, t) => n + t.credit, 0)
    const backendPaid = mixed.filter((t) => t.type === 'payment').reduce((n, t) => n + t.credit, 0)
    const backendBalance = mixed.reduce((n, t) => n + t.debit, 0) - mixed.reduce((n, t) => n + t.credit, 0)

    expect(s.sales).toBeCloseTo(backendSales, 10)
    expect(s.sales).toBe(69)
    expect(s.payments).toBeCloseTo(backendPaid, 10)
    expect(s.closing).toBeCloseTo(backendBalance, 10)
    expect(s.totalDue).toBeCloseTo(Math.max(0, backendBalance), 10)
    expect(s.availableAdvance).toBeCloseTo(Math.max(0, -backendBalance), 10)
    expect(s).toMatchObject({ transport: 4, transportCount: 1, invoiceCount: 2, opening: -30, otherCharges: 22.5, receiptTransport: 20, paidNow: 5, receipts: 70, otherPayments: 10.25, otherCredits: 0 })
    // −30 + 69 + 4 + 22.5 − 85.25 = −19.75: an advance.
    expect(s.closing).toBeCloseTo(-19.75, 10)
    expect(s.availableAdvance).toBeCloseTo(19.75, 10)
  })

  it('a date range carries the balance in, counts only the period and closes on its last day', () => {
    const rows = buildTradersLedger('c1', sources({ transactions: mixed }))
    const s = summarizeTradersLedger(rows, '2026-12-05', '2026-12-08')

    // Before 5 Dec: −30 + 9 + 4 − 5 = −22 (an advance brought forward).
    expect(s.broughtForward).toBe(-22)
    expect(s).toMatchObject({ opening: 0, sales: 60, invoiceCount: 1, transport: 0, otherCharges: 20, payments: 70 })
    // −22 + 60 + 20 − 70 = −12 on 8 Dec, whatever happened after.
    expect(s.closing).toBe(-12)
    expect(filterTradersLedger(rows, { from: '2026-12-05', to: '2026-12-08' }).map((r) => r.id)).toEqual(['40', '41', '50', '51'])
  })

  it('a period with no entries closes on the balance brought into it', () => {
    const rows = buildTradersLedger('c1', sources({ transactions: exampleRows }))
    const s = summarizeTradersLedger(rows, '2026-12-20')

    expect(s.broughtForward).toBe(8)
    expect(s.closing).toBe(8)
    expect(s.sales).toBe(0)
  })

  it('the balance check adds up to the closing balance', () => {
    const rows = buildTradersLedger('c1', sources({ transactions: mixed }))
    for (const [from, to] of [[undefined, undefined], ['2026-12-05', undefined], ['2026-12-03', '2026-12-09']] as const) {
      const s = summarizeTradersLedger(rows, from, to)
      const sum = balanceCheckTerms(s, from).reduce((n, t) => n + t.sign * t.amount, 0)
      expect(sum).toBeCloseTo(s.closing, 10)
    }
    const terms = balanceCheckTerms(summarizeTradersLedger(rows, '2026-12-05'), '2026-12-05')
    expect(terms[0]).toEqual({ label: 'Advance brought forward (before 5 Dec 2026)', amount: 22, sign: -1 })
  })

  it('a type filter narrows the rows but keeps each row’s whole-ledger balance', () => {
    const rows = buildTradersLedger('c1', sources({ transactions: [...exampleRows, ...receiptRows] }))

    expect(filterTradersLedger(rows, { kind: 'transport' }).map((r) => [r.id, r.balance])).toEqual([['31', 13]])
    expect(filterTradersLedger(rows, { kind: 'receipt_transport' }).map((r) => [r.id, r.balance])).toEqual([['40', 28]])
  })
})

describe('Traders customer ledger — money format and printed statement', () => {
  it('shows whole Taka, or paisa on every figure once any entry has paisa', () => {
    const whole = ledgerMoneyFormat(buildTradersLedger('c1', sources({ transactions: exampleRows })))
    const paisa = ledgerMoneyFormat(buildTradersLedger('c1', sources({ transactions: [...exampleRows, tx({ id: '60', date: '2026-12-09', type: 'payment', reference: 'PAY-9', credit: 0.5 })] })))

    expect(whole.exact).toBe(false)
    expect(whole.money(8)).toBe('৳ 8')
    expect(paisa.exact).toBe(true)
    expect(balanceLabel(7.5, paisa.money)).toBe('৳ 7.50 Due')
  })

  it('prints the shown rows with Traders branding, the party, a brought-forward line and Due/Advance in words', () => {
    const customer = { id: 'c1', name: 'Karim Builders', company: 'Karim & Sons', phone: '01700000000' } as Customer
    const rows = buildTradersLedger('c1', sources({ transactions: [...exampleRows, ...receiptRows] }))
    const { exact, money } = ledgerMoneyFormat(rows)
    const shown = filterTradersLedger(rows, { from: '2026-12-02' })
    const summary = summarizeTradersLedger(rows, '2026-12-02')
    const payload = tradersLedgerStatement({ customer, rows: shown, summary, from: '2026-12-02', money, exact, brand: { name: 'BHUIYAN TRADERS' } })

    expect(payload.brand?.name).toBe('BHUIYAN TRADERS')
    expect(payload.party).toEqual({ name: 'Karim & Sons', details: ['Karim Builders', '01700000000'] })
    expect(payload.subtitle).toBe('2 Dec 2026 – Today')
    expect(payload.columns.map((c) => c.label)).toEqual(['Date', 'Reference', 'Type', 'Details', 'Debit', 'Credit', 'Balance'])
    expect(payload.rows[0]).toMatchObject({ details: 'Balance brought forward (before 2 Dec 2026)', balance: '৳ 0' })
    expect(payload.rows[1]).toMatchObject({ reference: 'TRD-2026-003', type: 'Export invoice', debit: '৳ 9', balance: '৳ 9 Due' })
    expect(payload.rows[1]!.details).toBe('Export TRD-2026-003 · 3/4 Size Limestone: 3 TON × ৳ 3/TON = ৳ 9 · NV NV-12 · Truck DHA-11')
    expect(payload.rows[2]).toMatchObject({ type: 'Transportation cost', debit: '৳ 4', balance: '৳ 13 Due' })
    expect(payload.rows[3]).toMatchObject({ reference: 'TRD-2026-003 (PAY-001)', type: 'Paid now', credit: '৳ 5', balance: '৳ 8 Due' })
    expect(payload.rows[5]).toMatchObject({ reference: 'MR-2026-004 (PAY-002)', type: 'Money receipt', credit: '৳ 70', balance: '৳ 42 Advance' })
    expect(payload.totals).toEqual({ date: 'Total', debit: '৳ 33', credit: '৳ 75', balance: '৳ 42 Advance' })
    expect(payload.balance).toMatchObject({ label: 'Advance Amount', amount: '৳ 42' })
    expect(payload.meta).toContainEqual({ label: 'Transportation cost', value: '৳ 4' })
    expect(payload.footnote).toMatch(/not included in sales/)
  })

  it('a type-filtered statement totals only those rows and leaves the balance cell empty', () => {
    const customer = { id: 'c1', name: 'Karim Builders' } as Customer
    const rows = buildTradersLedger('c1', sources({ transactions: exampleRows }))
    const { exact, money } = ledgerMoneyFormat(rows)
    const payload = tradersLedgerStatement({ customer, rows: filterTradersLedger(rows, { kind: 'transport' }), summary: summarizeTradersLedger(rows), kindLabel: 'Transportation cost', money, exact, brand: { name: 'BHUIYAN TRADERS' } })

    expect(payload.subtitle).toBe('All dates · Transportation cost')
    expect(payload.rows).toHaveLength(1)
    expect(payload.totals).toEqual({ date: 'Total', debit: '৳ 4', credit: '৳ 0', balance: '' })
  })
})
