import { describe, expect, it } from 'vitest'
import type { Customer, CustomerTransaction, MeshSize, Product, Sale, SaleItem } from '@/types'
import { buildSaleSummaries, buildSaleTransactions, compareSalesByDate, filterSaleSummaries } from '@/utils/sales'
import { salesRegisterLines, salesRegisterPayload, salesRegisterTotals } from '@/utils/salesRegister'
import { printPayloadToCsv } from '@/features/reports/PrintSheet'

/**
 * The Sales page's register export and its product filter. The corner cases
 * that matter for money: a multi-product invoice must not leak the other
 * products' tons/amounts into a product's totals, a reversed sale is listed
 * but never counted, raw material has no bags, and Rate/Ton never reaches a
 * user without SALES_RATE_VIEW.
 */

const products: Product[] = [
  { id: 'grey', name: 'Grey Limestone', code: 'GRL', unit: 'Ton', active: true, createdAt: '' },
  { id: 'white', name: 'Vietnam White Limestone', code: 'VWL', unit: 'Ton', active: true, createdAt: '' },
  // Inactive products still appear on old sales and must stay filterable.
  { id: 'old', name: 'Old Oman Red', code: 'OOR', unit: 'Ton', active: false, createdAt: '' },
]
const meshSizes: MeshSize[] = [
  { id: 'm250', name: '250', bagKg: 50, active: true, createdAt: '' },
  { id: 'm400', name: '400', bagKg: 50, active: true, createdAt: '' },
]
const customers: Customer[] = [
  { id: 'c1', name: 'Dhaka Ceramics Ltd', openingBalance: 0, active: true, createdAt: '' },
  { id: 'c2', name: 'Feed Mills BD', openingBalance: 0, active: true, createdAt: '' },
]

const sales: Sale[] = [
  // Mixed invoice: grey 200 bags (10 Ton @ 5,000 = 50,000) + white 100 bags (5 Ton @ 4,500 = 22,500) = 72,500, 30,000 paid.
  { id: 's1', invoiceNo: 'INV-2026-001', date: '2026-12-01', customerId: 'c1', truckNo: 'DHA-1', paidAtSale: 30_000, createdAt: '2026-12-01T08:00:00Z' },
  // White only: 40 bags (2 Ton @ 4,500 = 9,000), fully paid.
  { id: 's2', invoiceNo: 'INV-2026-002', date: '2026-12-02', customerId: 'c2', paidAtSale: 9_000, createdAt: '2026-12-02T08:00:00Z' },
  // Raw material grey, 3.5 Ton by weight @ 3,000 = 10,500, nothing paid — no bags.
  { id: 's3', invoiceNo: 'INV-2026-003', date: '2026-12-03', customerId: 'c1', saleType: 'raw_material', paidAtSale: 0, createdAt: '2026-12-03T08:00:00Z' },
  // Reversed grey sale: 20 bags (1 Ton @ 5,000) — listed, never counted.
  { id: 's4', invoiceNo: 'INV-2026-004', date: '2026-12-04', customerId: 'c2', paidAtSale: 0, reversedOn: '2026-12-04', reversalReason: 'Mistake', createdAt: '2026-12-04T08:00:00Z' },
  // Inactive product, older date.
  { id: 's5', invoiceNo: 'INV-2026-005', date: '2026-11-15', customerId: 'c2', paidAtSale: 2_000, createdAt: '2026-11-15T08:00:00Z' },
]
const items: SaleItem[] = [
  { id: 'i1', saleId: 's1', productId: 'grey', meshSizeId: 'm250', bags: 200, ratePerTon: 5_000 },
  { id: 'i2', saleId: 's1', productId: 'white', meshSizeId: 'm400', bags: 100, ratePerTon: 4_500 },
  { id: 'i3', saleId: 's2', productId: 'white', meshSizeId: 'm250', bags: 40, ratePerTon: 4_500 },
  { id: 'i4', saleId: 's3', productId: 'grey', meshSizeId: null, bags: 0, ratePerTon: 3_000, actualWeightTon: 3.5 },
  { id: 'i5', saleId: 's4', productId: 'grey', meshSizeId: 'm250', bags: 20, ratePerTon: 5_000 },
  { id: 'i6', saleId: 's5', productId: 'old', meshSizeId: 'm250', bags: 40, ratePerTon: 2_500 },
]
const amounts: Record<string, number> = { s1: 72_500, s2: 9_000, s3: 10_500, s4: 5_000, s5: 5_000 }
const txns: CustomerTransaction[] = [
  ...sales.flatMap((sale) => buildSaleTransactions({ sale, totalAmount: amounts[sale.id], paymentReference: `${sale.invoiceNo}-PD` })),
  {
    id: 'rev4', customerId: 'c2', date: '2026-12-04', type: 'sale_reversal', reference: 'INV-2026-004-REV',
    description: 'Reversal', debit: 0, credit: 5_000, referenceSaleId: 's4', createdAt: '2026-12-04T09:00:00Z',
  },
]

const summaries = buildSaleSummaries(sales, items, products, meshSizes, customers, txns)
const byProduct = (productId?: string) => filterSaleSummaries(summaries, { productId })
/** Sales come back newest first (the register's order); membership is what these assert. */
const ids = (list: Array<{ id: string }>) => list.map((s) => s.id).sort()
const lineIds = (lines: Array<{ item: { id: string } | null }>) => lines.map((l) => l.item?.id ?? '').sort()

describe('product filter (filterSaleSummaries)', () => {
  it('keeps every invoice that contains the product, including mixed invoices and raw material', () => {
    expect(ids(byProduct('grey'))).toEqual(['s1', 's3', 's4'])
    expect(ids(byProduct('white'))).toEqual(['s1', 's2'])
  })

  it('works for an inactive product that only appears on old sales', () => {
    expect(byProduct('old').map((s) => s.id)).toEqual(['s5'])
  })

  it('returns nothing for a product with no sales, and everything without a product', () => {
    expect(byProduct('no-such-product')).toEqual([])
    expect(byProduct(undefined)).toHaveLength(5)
  })

  it('combines with the customer, type and date filters', () => {
    expect(ids(filterSaleSummaries(summaries, { productId: 'grey', customerId: 'c1' }))).toEqual(['s1', 's3'])
    expect(filterSaleSummaries(summaries, { productId: 'grey', saleType: 'raw_material' }).map((s) => s.id)).toEqual(['s3'])
    expect(filterSaleSummaries(summaries, { productId: 'grey', from: '2026-12-02', to: '2026-12-03' }).map((s) => s.id)).toEqual(['s3'])
  })
})

describe('register lines', () => {
  it('keeps the register order (newest first), with each invoice\'s lines together in entry order', () => {
    expect(salesRegisterLines(summaries).map((l) => l.item?.id)).toEqual(['i5', 'i4', 'i3', 'i1', 'i2', 'i6'])
  })

  it('is one row per invoice line with no product chosen', () => {
    expect(lineIds(salesRegisterLines(summaries))).toEqual(['i1', 'i2', 'i3', 'i4', 'i5', 'i6'])
  })

  it("is only the chosen product's lines — a mixed invoice contributes just its matching line", () => {
    expect(lineIds(salesRegisterLines(byProduct('white'), 'white'))).toEqual(['i2', 'i3'])
    expect(lineIds(salesRegisterLines(byProduct('grey'), 'grey'))).toEqual(['i1', 'i4', 'i5'])
  })

  it('still lists an invoice with no lines when no product is chosen, and drops it when one is', () => {
    const bare = { ...summaries[1], id: 'bare', items: [] }
    expect(salesRegisterLines([bare])).toEqual([{ sale: bare, item: null }])
    expect(salesRegisterLines([bare], 'white')).toEqual([])
  })
})

describe('totals', () => {
  it('counts every standing line without a product, and never the reversed sale', () => {
    const t = salesRegisterTotals(summaries)
    expect(t.invoices).toBe(4) // s4 reversed
    expect(t.ton).toBeCloseTo(10 + 5 + 2 + 3.5 + 2, 6)
    expect(t.amount).toBe(72_500 + 9_000 + 10_500 + 5_000)
    expect(t.bags).toBe(200 + 100 + 40 + 40) // raw material has no bags
    expect(t.mixedInvoices).toBe(0)
  })

  it("sums only the chosen product's lines, so the other product on a mixed invoice is never counted", () => {
    const grey = salesRegisterTotals(byProduct('grey'), 'grey')
    expect(grey.invoices).toBe(2) // s1, s3 — s4 reversed
    expect(grey.ton).toBeCloseTo(10 + 3.5, 6)
    expect(grey.amount).toBe(50_000 + 10_500) // not s1's 22,500 of white
    expect(grey.bags).toBe(200)

    const white = salesRegisterTotals(byProduct('white'), 'white')
    expect(white.ton).toBeCloseTo(5 + 2, 6)
    expect(white.amount).toBe(22_500 + 9_000)
  })

  it('reports paid/due per whole invoice and flags mixed invoices', () => {
    const grey = salesRegisterTotals(byProduct('grey'), 'grey')
    expect(grey.paid).toBe(30_000) // s1's whole payment; s3 unpaid
    expect(grey.due).toBe(42_500 + 10_500)
    expect(grey.mixedInvoices).toBe(1) // s1 also has white
    expect(salesRegisterTotals(byProduct('old'), 'old').mixedInvoices).toBe(0)
  })

  it('is all zeros for an empty selection', () => {
    expect(salesRegisterTotals([], 'grey')).toEqual({ invoices: 0, ton: 0, bags: 0, amount: 0, paid: 0, due: 0, transport: 0, mixedInvoices: 0 })
  })

  it('product totals across all products add up to the unfiltered totals', () => {
    const all = salesRegisterTotals(summaries)
    const parts = ['grey', 'white', 'old'].map((p) => salesRegisterTotals(byProduct(p), p))
    expect(parts.reduce((s, t) => s + t.amount, 0)).toBe(all.amount)
    expect(parts.reduce((s, t) => s + t.ton, 0)).toBeCloseTo(all.ton, 6)
    expect(parts.reduce((s, t) => s + t.bags, 0)).toBe(all.bags)
  })
})

describe('export payload (CSV / PDF)', () => {
  const base = { rangeLabel: 'All dates', canViewRate: true }

  it('includes Rate / Ton only for users who may see it — never in the CSV otherwise', () => {
    const withRate = salesRegisterPayload({ ...base, sales: summaries })
    const without = salesRegisterPayload({ ...base, sales: summaries, canViewRate: false })

    expect(withRate.columns.map((c) => c.key)).toContain('rate')
    expect(without.columns.map((c) => c.key)).not.toContain('rate')
    expect(without.rows.every((r) => !('rate' in r))).toBe(true)

    const csv = printPayloadToCsv(without)
    expect(csv).not.toMatch(/Rate/i)
    expect(csv).not.toContain('5,000.00') // grey's rate never appears…
    expect(printPayloadToCsv(withRate)).toMatch(/Rate \/ Ton/)
  })

  it('lists the reversed sale, marks it, and explains it is not counted', () => {
    const p = salesRegisterPayload({ ...base, sales: summaries })
    const reversed = p.rows.find((r) => r.invoice === 'INV-2026-004')!
    expect(reversed.status).toBe('Reversed (not counted)')
    expect(p.footnote).toMatch(/not counted/)
    expect(p.totals?.invoice).toBe('Total (4)')
  })

  it('shows — for bags on raw material lines', () => {
    const raw = salesRegisterPayload({ ...base, sales: summaries }).rows.find((r) => r.invoice === 'INV-2026-003')!
    expect(raw.bags).toBe('—')
    expect(raw.mesh).toBe('Loose (raw)') // the app's own label for a raw line
    expect(raw.type).toBe('Raw material')
    expect(raw.ton).toBe('3.50')
  })

  it("is titled by product and totals only that product's lines", () => {
    const p = salesRegisterPayload({ ...base, sales: byProduct('white'), productId: 'white', productName: 'Vietnam White Limestone' })
    expect(p.title).toBe('Vietnam White Limestone — Sales Register')
    expect(p.rows.map((r) => r.product)).toEqual(['Vietnam White Limestone', 'Vietnam White Limestone'])
    expect(p.totals?.bags).toBe('140')
    expect(p.meta?.find((m) => m.label === 'Product')?.value).toBe('Vietnam White Limestone')
    expect(p.meta?.some((m) => /also contain other products/.test(m.label))).toBe(true)
  })

  it('carries the active filters into the document', () => {
    const p = salesRegisterPayload({ ...base, sales: summaries, filters: [{ label: 'Customer', value: 'Feed Mills BD' }] })
    expect(p.meta?.[0]).toEqual({ label: 'Customer', value: 'Feed Mills BD' })
  })

  it('is a valid, empty register for an empty selection', () => {
    const p = salesRegisterPayload({ ...base, sales: [] })
    expect(p.rows).toEqual([])
    expect(p.totals?.invoice).toBe('Total (0)')
    expect(p.footnote).toBeUndefined()
  })

  it('quotes names with commas and quotes safely in the CSV', () => {
    const tricky = summaries.map((s) => (s.id === 's2' ? { ...s, customerName: 'Feed, "Mills" BD' } : s))
    const csv = printPayloadToCsv(salesRegisterPayload({ ...base, sales: tricky }))
    expect(csv).toContain('"Feed, ""Mills"" BD"')
  })
})

describe('transport cost (recorded beside the sale, never part of Amount)', () => {
  // s1 is a two-line invoice; s4 is reversed. Same lines and amounts as above.
  const withTransport = buildSaleSummaries(
    sales.map((sale) =>
      sale.id === 's1' ? { ...sale, transportCost: 1_500.5 } : sale.id === 's4' ? { ...sale, transportCost: 800 } : sale.id === 's3' ? { ...sale, transportCost: 2_000 } : sale,
    ),
    items, products, meshSizes, customers, txns,
  )
  const base = { rangeLabel: 'All dates', canViewRate: true }

  it('leaves every amount, paid and due exactly as it was', () => {
    const before = salesRegisterTotals(summaries)
    const after = salesRegisterTotals(withTransport)
    expect(after).toEqual({ ...before, transport: 3_500.5 }) // 1,500.50 + 2,000; the reversed sale's 800 is not counted
    expect(before.transport).toBe(0) // older sales without the field
    expect(withTransport.find((s) => s.id === 's1')!.totalAmount).toBe(72_500)
  })

  it('is printed once per invoice — on its first row — and totalled once', () => {
    const p = salesRegisterPayload({ ...base, sales: withTransport })
    expect(p.columns.map((c) => c.label)).toContain('Transport')
    const s1 = p.rows.filter((r) => r.invoice === 'INV-2026-001')
    expect(s1.map((r) => r.transport)).toEqual(['৳ 1,500.50', ''])
    expect(s1.map((r) => r.amount)).toEqual(['৳ 50,000', '৳ 22,500'])
    expect(p.rows.find((r) => r.invoice === 'INV-2026-002')!.transport).toBe('—')
    expect(p.rows.find((r) => r.invoice === 'INV-2026-003')!.transport).toBe('৳ 2,000')
    expect(p.totals).toMatchObject({ amount: salesRegisterPayload({ ...base, sales: summaries }).totals!.amount, transport: '৳ 3,500.50' })
    expect(p.meta).toEqual(expect.arrayContaining([{ label: 'Transport cost (not in Amount)', value: '৳ 3,500.50' }]))
    expect(p.footnote).toContain('Transport cost is shown once per invoice and is not included in Amount.')
    expect(printPayloadToCsv(p)).toContain('"Transport"')
    // No transport recorded anywhere: no summary line or note, just the empty column.
    const plain = salesRegisterPayload({ ...base, sales: summaries })
    expect(plain.meta?.some((m) => m.label.startsWith('Transport'))).toBe(false)
    expect(plain.footnote ?? '').not.toContain('Transport')
  })

  it('with a product chosen, stays a whole-invoice figure shown once', () => {
    const p = salesRegisterPayload({ ...base, sales: filterSaleSummaries(withTransport, { productId: 'white' }), productId: 'white', productName: 'Vietnam White Limestone' })
    expect(p.rows.find((r) => r.invoice === 'INV-2026-001')!.transport).toBe('৳ 1,500.50')
    expect(p.totals!.transport).toBe('৳ 1,500.50')
  })
})

describe('Sales register order — latest sale date first', () => {
  // The register's default view: compareSalesByDate, newest first (as useSortableSearch applies 'desc').
  const registerOrder = <T extends { id: string; date: string; createdAt?: string }>(rows: T[]) =>
    [...rows].sort(compareSalesByDate).reverse().map((r) => r.id)

  const sale = (id: string, date: string, createdAt: string) => ({ id, date, createdAt })

  it('orders by sale date, latest first, regardless of when each sale was entered', () => {
    const rows = [
      sale('1', '2026-12-10', '2026-12-10T08:00:00Z'),
      sale('2', '2026-11-28', '2026-11-28T09:00:00Z'),
      // Entered last, but back-dated: it belongs between the two, not on top.
      sale('3', '2026-12-01', '2026-12-11T15:00:00Z'),
    ]
    expect(registerOrder(rows)).toEqual(['1', '3', '2'])
  })

  it('puts the most recently created first among sales on the same date', () => {
    const rows = [
      sale('10', '2026-12-10', '2026-12-10T08:00:00Z'),
      sale('11', '2026-12-10', '2026-12-10T17:30:00Z'),
      sale('12', '2026-12-09', '2026-12-10T18:00:00Z'),
      sale('13', '2026-12-10', '2026-12-10T12:00:00Z'),
    ]
    expect(registerOrder(rows)).toEqual(['11', '13', '10', '12'])
  })

  it('falls back to the id when same-day sales share a creation time, so the order is stable', () => {
    const rows = [sale('7', '2026-12-10', '2026-12-10T08:00:00Z'), sale('9', '2026-12-10', '2026-12-10T08:00:00Z'), sale('8', '2026-12-10', '2026-12-10T08:00:00Z')]
    expect(registerOrder(rows)).toEqual(['9', '8', '7'])
    expect(registerOrder([...rows].reverse())).toEqual(['9', '8', '7'])
  })

  it('compares real dates across months and years, not text', () => {
    const rows = [sale('a', '2025-12-31', '2025-12-31T10:00:00Z'), sale('b', '2026-01-02', '2026-01-02T10:00:00Z'), sale('c', '2026-01-10', '2026-01-10T10:00:00Z')]
    expect(registerOrder(rows)).toEqual(['c', 'b', 'a'])
  })
})
