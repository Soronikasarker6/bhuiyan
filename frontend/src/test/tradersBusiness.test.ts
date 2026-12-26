import { describe, expect, it } from 'vitest'
import type { Customer, CustomerTransaction, Product, TraderExport, TraderImport } from '@/types'
import {
  estimateOther,
  fromRecord,
  initialTonFeet,
  quantityTotals,
  restoreEstimate,
  setOther,
  setQuantity,
  setUnit,
  toPayload,
} from '@/utils/tonFeet'
import {
  customerDues,
  customerWiseRows,
  exportReport,
  exportTotals,
  importReport,
  importTotals,
  invoicePayload,
  transportText,
  productWiseRows,
} from '@/utils/tradersReports'
import { printPayloadToCsv } from '@/features/reports/PrintSheet'

/**
 * Bhuiyan Traders' TON/Feet rules on the client (confirmed with the owner):
 * one billed unit per record; the other unit is an *estimate* (≈ 25 Feet per
 * TON, configurable) unless an actual measurement is typed; an actual figure
 * is never overwritten; reports total each billed unit separately and never
 * add an estimate to an actual quantity.
 */

const F = 25

describe('TON ↔ Feet form state', () => {
  it('estimates the other unit from the billed quantity', () => {
    expect(estimateOther('ton', 12, F)).toBe(300)
    expect(estimateOther('feet', 1000, F)).toBe(40)
    expect(estimateOther('feet', 10, 3)).toBe(3.333)
    expect(estimateOther('ton', 0, F)).toBe(0)
    expect(estimateOther('ton', 5, 0)).toBe(0)
  })

  it('keeps an estimate following the billed quantity', () => {
    let s = setQuantity(initialTonFeet('ton'), '10', F)
    expect(s).toMatchObject({ quantity: '10', other: '250', otherIsEstimate: true })
    s = setQuantity(s, '12', F)
    expect(s.other).toBe('300')
  })

  it('never overwrites an actual measurement when the billed quantity changes', () => {
    let s = setQuantity(initialTonFeet('ton'), '10', F)
    s = setOther(s, '270', F) // measured: 270 Feet
    expect(s.otherIsEstimate).toBe(false)
    s = setQuantity(s, '11', F)
    expect(s).toMatchObject({ quantity: '11', other: '270', otherIsEstimate: false })
  })

  it('returns to the estimate only when asked (or when the actual is cleared)', () => {
    let s = setOther(setQuantity(initialTonFeet('ton'), '10', F), '270', F)
    expect(restoreEstimate(s, F)).toMatchObject({ other: '250', otherIsEstimate: true })
    s = setOther(s, '', F)
    expect(s).toMatchObject({ other: '250', otherIsEstimate: true })
  })

  it('switching the billed unit keeps each figure with its own unit', () => {
    // An actual measurement on both sides simply swaps roles.
    const measured = setOther(setQuantity(initialTonFeet('ton'), '10', F), '270', F)
    expect(setUnit(measured, 'feet', F)).toMatchObject({ unit: 'feet', quantity: '270', other: '10', otherIsEstimate: false })
    // An estimated other side: the typed TON stays TON (now as the actual), Feet is estimated from it.
    const estimated = setQuantity(initialTonFeet('ton'), '10', F)
    expect(setUnit(estimated, 'feet', F)).toMatchObject({ unit: 'feet', quantity: '250', other: '10', otherIsEstimate: false })
  })

  it('sends estimates as "not entered" so the server computes them', () => {
    expect(toPayload(setQuantity(initialTonFeet('ton'), '10', F))).toEqual({ unit: 'ton', ton: 10, feet: null, other_is_estimate: true })
    expect(toPayload(setOther(setQuantity(initialTonFeet('feet'), '400', F), '15', F))).toEqual({ unit: 'feet', ton: 15, feet: 400, other_is_estimate: false })
  })

  it('round-trips a stored record for editing', () => {
    expect(fromRecord({ unit: 'feet', ton: 15, feet: 400, tonEstimated: false, feetEstimated: false, feetPerTon: 25 }))
      .toEqual({ unit: 'feet', quantity: '400', other: '15', otherIsEstimate: false })
    expect(fromRecord({ unit: 'ton', ton: 10, feet: 250, tonEstimated: false, feetEstimated: true, feetPerTon: 25 }).otherIsEstimate).toBe(true)
  })
})

// ------------------------------------------------------------- report data

const imp = (o: Partial<TraderImport>): TraderImport => ({
  id: 'i', date: '2026-12-01', boatName: 'MV One', unit: 'ton', ton: 100, feet: 2500, tonEstimated: false, feetEstimated: true,
  feetPerTon: 25, pricePerTon: 2500, pricePerFeet: 90, total: 250000, paidAmount: 0, paidAccountId: null, createdAt: '', ...o,
})
const imports = [
  imp({ id: 'i1' }),
  imp({ id: 'i2', boatName: 'MV Two', unit: 'feet', ton: 40, feet: 1000, tonEstimated: true, feetEstimated: false, total: 90000, paidAmount: 50000 }),
]

const products: Product[] = [
  { id: 'p1', name: '3/4 Size Limestone', code: 'TR-34', unit: 'Ton', active: true, createdAt: '' },
  { id: 'p2', name: 'Dust', code: 'TR-DUST', unit: 'Ton', active: true, createdAt: '' },
]
const customers: Customer[] = [
  { id: 'c1', name: 'Karim Builders', openingBalance: 0, active: true, createdAt: '', phone: '017' },
  { id: 'c2', name: 'Rahim', openingBalance: 0, active: true, createdAt: '' },
]
const line = (o: Partial<TraderExport['items'][number]>): TraderExport['items'][number] => ({
  id: 'l', productId: 'p1', unit: 'ton', ton: 10, feet: 250, tonEstimated: false, feetEstimated: true, feetPerTon: 25, rate: 3000, lineTotal: 30000, ...o,
})
const exports: TraderExport[] = [
  { id: 'e1', invoiceNo: 'TRD-2026-001', date: '2026-12-02', customerId: 'c1', total: 54000, paidAmount: 20000, paidAccountId: '1', createdAt: '',
    items: [line({ id: 'l1' }), line({ id: 'l2', productId: 'p2', unit: 'feet', ton: 8, feet: 200, tonEstimated: true, feetEstimated: false, rate: 120, lineTotal: 24000 })] },
  { id: 'e2', invoiceNo: 'TRD-2026-002', date: '2026-12-03', customerId: 'c2', total: 15000, paidAmount: 0, paidAccountId: null, createdAt: '',
    items: [line({ id: 'l3', ton: 5, feet: 125, rate: 3000, lineTotal: 15000 })] },
]
const ledger: CustomerTransaction[] = [
  { id: 't1', customerId: 'c1', date: '2026-12-02', type: 'sale', reference: 'TRD-2026-001', description: '', debit: 54000, credit: 0, createdAt: '' },
  { id: 't2', customerId: 'c1', date: '2026-12-02', type: 'payment', reference: 'PAY-001', description: '', debit: 0, credit: 20000, createdAt: '' },
  { id: 't3', customerId: 'c2', date: '2026-12-03', type: 'sale', reference: 'TRD-2026-002', description: '', debit: 15000, credit: 0, createdAt: '' },
  { id: 't4', customerId: 'c1', date: '2026-12-04', type: 'payment', reference: 'PAY-002', description: '', debit: 0, credit: 4000, createdAt: '' },
]
const opts = { rangeLabel: 'Dec 2026', brand: { name: 'BHUIYAN TRADERS' } }

describe('Traders report figures', () => {
  it('totals each billed unit separately — no estimate is ever added in', () => {
    expect(quantityTotals(imports)).toEqual({ billedTon: 100, billedFeet: 1000 })
    expect(importTotals(imports)).toMatchObject({ count: 2, value: 340000, paid: 50000 })
    // Export: 10 TON + 5 TON billed in TON, 200 Feet billed in Feet (the 8 TON estimate is not added).
    expect(exportTotals(exports)).toMatchObject({ billedTon: 15, billedFeet: 200, value: 69000, paidNow: 20000 })
  })

  it('product-wise rows keep TON and Feet apart', () => {
    expect(productWiseRows(exports, products)).toEqual([
      expect.objectContaining({ name: '3/4 Size Limestone', billedTon: 15, billedFeet: 0, amount: 45000 }),
      expect.objectContaining({ name: 'Dust', billedTon: 0, billedFeet: 200, amount: 24000 }),
    ])
  })

  it('customer dues include later payments', () => {
    const dues = customerDues(customers, ledger)
    expect(dues.get('c1')).toBe(30000) // 54,000 − 20,000 − 4,000
    expect(dues.get('c2')).toBe(15000)
    expect(customerWiseRows(exports, customers, ledger)).toEqual([
      expect.objectContaining({ name: 'Karim Builders', invoices: 1, amount: 54000, paidNow: 20000, due: 30000 }),
      expect.objectContaining({ name: 'Rahim', invoices: 1, amount: 15000, due: 15000 }),
    ])
  })

  it('counts an opening balance once — it is already a ledger entry', () => {
    const withOpening = [{ ...customers[0], openingBalance: 12000 }]
    const rows = [{ id: 'o1', customerId: 'c1', date: '2026-01-01', type: 'opening_balance', reference: 'OPN-001', description: 'Opening balance', debit: 12000, credit: 0, createdAt: '' }] as never
    expect(customerDues(withOpening, rows).get('c1')).toBe(12000)
    const advance = [{ id: 'o2', customerId: 'c1', date: '2026-01-01', type: 'opening_balance', reference: 'OPN-002', description: 'Opening balance', debit: 0, credit: 3000, createdAt: '' }] as never
    expect(customerDues([{ ...customers[0], openingBalance: -3000 }], advance).get('c1')).toBe(-3000)
  })

  it('import report marks estimates and prices each row in its billed unit', () => {
    const p = importReport(imports, opts)
    expect(p.brand?.name).toBe('BHUIYAN TRADERS')
    expect(p.rows[0]).toMatchObject({ billed: '100 TON', other: '≈ 2,500 Feet (est.)', rate: '৳ 2,500/TON' })
    expect(p.rows[1]).toMatchObject({ billed: '1,000 Feet', other: '≈ 40 TON (est.)', rate: '৳ 90/Feet' })
    expect(p.meta).toEqual(expect.arrayContaining([{ label: 'Billed in TON', value: '100 TON' }, { label: 'Billed in Feet', value: '1,000 Feet' }]))
  })

  it('export report is one row per line, and CSV-safe', () => {
    const p = exportReport(exports, customers, products, opts)
    expect(p.rows).toHaveLength(3)
    expect(p.rows[1]).toMatchObject({ product: 'Dust', billed: '200 Feet', rate: '৳ 120/Feet', amount: '৳ 24,000' })
    expect(printPayloadToCsv(p)).toContain('"TRD-2026-001"')
  })

  it('invoice shows the balance after the amount paid at sale', () => {
    const p = invoicePayload(exports[0]!, customers[0], products, { brand: opts.brand })
    expect(p.title).toBe('Invoice TRD-2026-001')
    expect(p.footnote).toContain('Paid at sale: ৳ 20,000 · Balance: ৳ 34,000')
    expect(invoicePayload(exports[1]!, customers[1], products, { brand: opts.brand }).footnote).toContain('Amount due: ৳ 15,000')
  })

  it('NV No. and Truck No. appear in the import, export and invoice exports, with — when not recorded', () => {
    const imp2 = [{ ...imports[0]!, nvNo: 'NV-7781', truckNo: 'DHA-1234' }, imports[1]!]
    const ir = importReport(imp2, opts)
    expect(ir.columns.map((c) => c.label)).toEqual(expect.arrayContaining(['NV No.', 'Truck No.']))
    expect(ir.rows[0]).toMatchObject({ nv: 'NV-7781', truck: 'DHA-1234' })
    expect(ir.rows[1]).toMatchObject({ nv: '—', truck: '—' })
    expect(printPayloadToCsv(ir)).toContain('"NV No.","Truck No."')
    expect(printPayloadToCsv(ir)).toContain('"NV-7781","DHA-1234"')

    const exp2 = [{ ...exports[0]!, nvNo: 'NV-4410', truckNo: null }, ...exports.slice(1)]
    const er = exportReport(exp2, customers, products, opts)
    // One row per line, each carrying its invoice's numbers.
    expect(er.rows.filter((r) => r.nv === 'NV-4410')).toHaveLength(exports[0]!.items.length)
    expect(er.rows.every((r) => r.truck === '—')).toBe(true)

    const inv = invoicePayload(exp2[0]!, customers[0], products, { brand: opts.brand })
    expect(inv.meta).toEqual(expect.arrayContaining([{ label: 'NV No.', value: 'NV-4410' }, { label: 'Truck No.', value: '—' }]))
  })

  it('charged transport is shown once per invoice, kept out of the sales amount and added to the grand total', () => {
    // e1 has two lines; its transport must not repeat per line or be summed twice.
    const withTransport = [{ ...exports[0]!, transportCost: 2500.5, transportCharged: true }, { ...exports[1]!, transportCost: null }]

    const t = exportTotals(withTransport)
    expect(t.value).toBe(69000) // product lines only, unchanged
    expect(t.transport).toBe(2500.5)
    expect(t.grand).toBe(71500.5)
    expect(exportTotals(exports).transport).toBe(0) // invoices without transport
    expect(exportTotals(exports).grand).toBe(69000)

    const er = exportReport(withTransport, customers, products, opts)
    expect(er.columns.map((c) => c.label)).toEqual(expect.arrayContaining(['Transport', 'Grand total']))
    expect(er.rows.map((r) => r.transport)).toEqual(['৳ 2,500.50', '', '—'])
    expect(er.rows.map((r) => r.amount)).toEqual(['৳ 30,000', '৳ 24,000', '৳ 15,000'])
    expect(er.totals).toMatchObject({ amount: '৳ 69,000', transport: '৳ 2,500.50' })
    expect(er.meta).toEqual(expect.arrayContaining([{ label: 'Transport charged', value: '৳ 2,500.50' }]))
    expect(printPayloadToCsv(er)).toContain('"Transport"')
    expect(transportText({ transportCost: 3000 })).toBe('৳ 3,000')
    expect(transportText({ transportCost: 0 })).toBe('—')

    // The invoice lists transport as its own line and closes on the grand total.
    const inv = invoicePayload({ ...exports[0]!, total: 9, paidAmount: 0, transportCost: 4, transportCharged: true }, customers[0], products, { brand: opts.brand })
    expect(inv.rows.at(-1)).toMatchObject({ product: 'Transportation cost', amount: '৳ 4' })
    expect(inv.totals).toEqual({ product: 'Grand total', amount: '৳ 13' })
    expect(inv.footnote).toContain('Amount due: ৳ 13')
    const paid = invoicePayload({ ...exports[0]!, total: 9, paidAmount: 5, transportCost: 4, transportCharged: true }, customers[0], products, { brand: opts.brand })
    expect(paid.footnote).toContain('Paid at sale: ৳ 5 · Balance: ৳ 8')

    // No transport: the invoice is exactly as before.
    const plain = invoicePayload(withTransport[1]!, customers[1], products, { brand: opts.brand })
    expect(plain.totals).toEqual({ product: 'Total', amount: '৳ 15,000' })
    expect(plain.rows.some((r) => r.product === 'Transportation cost')).toBe(false)
    expect(plain.footnote).not.toContain('Transport')
  })

  it('an invoice saved before transport was charged prints and totals only what is charged', () => {
    const older = { ...exports[0]!, transportCost: 4, transportCharged: false }
    expect(exportTotals([older]).transport).toBe(0)
    expect(exportTotals([older]).grand).toBe(exportTotals([older]).value)
    const inv = invoicePayload(older, customers[0], products, { brand: opts.brand })
    expect(inv.totals).toEqual({ product: 'Total', amount: '৳ 54,000' })
    expect(inv.footnote).toContain('not included in the total')
  })
})
