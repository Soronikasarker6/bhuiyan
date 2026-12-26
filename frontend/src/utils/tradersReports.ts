import type { PrintPayload } from '@/features/reports/PrintSheet'
import type { Customer, CustomerTransaction, ID, Product, TraderExport, TraderImport } from '@/types'
import { formatCurrency, formatDate, formatTransportCost as formatTransport } from '@/utils/format'
import { billedQuantity, quantityTotals, UNIT_LABEL } from '@/utils/tonFeet'

/**
 * Bhuiyan Traders' reports, as plain data — one function per report, so the
 * screen, the PDF and the CSV can never disagree, and every figure can be
 * unit-tested.
 *
 * Quantities are always totalled per BILLED unit: TON-billed and Feet-billed
 * quantities are reported separately and an estimated conversion is never
 * added to an actual quantity (no double counting).
 */

export interface ReportOptions {
  rangeLabel: string
  brand: PrintPayload['brand'] & object
  footnote?: string
}

export const qty = (n: number | null | undefined) => (n ?? 0).toLocaleString('en-US', { maximumFractionDigits: 3 })

export function inRange(date: string, from?: string, to?: string): boolean {
  return (!from || date >= from) && (!to || date <= to)
}

/** Customer's due: invoices minus everything received (positive = they owe). */
export function customerDues(customers: Customer[], ledger: CustomerTransaction[]): Map<ID, number> {
  // The opening balance is already an entry on the ledger (type opening_balance) —
  // start from zero so it isn't counted twice. Same as Industry and the backend.
  const dues = new Map<ID, number>(customers.map((c) => [c.id, 0]))
  for (const t of ledger) dues.set(t.customerId, (dues.get(t.customerId) ?? 0) + t.debit - t.credit)
  return dues
}

export function importTotals(imports: TraderImport[]) {
  const q = quantityTotals(imports)
  return {
    count: imports.length,
    billedTon: q.billedTon,
    billedFeet: q.billedFeet,
    value: imports.reduce((s, i) => s + i.total, 0),
    paid: imports.reduce((s, i) => s + i.paidAmount, 0),
  }
}

const money2 = (n: number) => Math.round(n * 100) / 100

type TransportFields = Pick<TraderExport, 'transportCost' | 'transportCharged'>

/** The transportation cost on the customer's ledger for this export (its own debit); 0 when none. */
export const chargedTransport = (e: TransportFields) => (e.transportCharged && e.transportCost && e.transportCost > 0 ? e.transportCost : 0)

/** What the export adds to the customer's due: the product total plus the transportation charged. */
export const exportGrandTotal = (e: Pick<TraderExport, 'total'> & TransportFields) => money2(e.total + chargedTransport(e))

export function exportTotals(exports: TraderExport[]) {
  const lines = exports.flatMap((e) => e.items)
  const q = quantityTotals(lines)
  const value = exports.reduce((s, e) => s + e.total, 0)
  const transport = money2(exports.reduce((s, e) => s + chargedTransport(e), 0))
  return {
    count: exports.length,
    billedTon: q.billedTon,
    billedFeet: q.billedFeet,
    /** Product lines only. */
    value,
    paidNow: exports.reduce((s, e) => s + e.paidAmount, 0),
    /** Transportation charged to customers (separate ledger debits); never part of `value`. */
    transport,
    /** Products + transportation charged: what these exports added to customers' dues. */
    grand: money2(value + transport),
  }
}

/** An invoice's transport cost for display: "—" when none was recorded. */
export const transportText = (e: Pick<TraderExport, 'transportCost'>) => (e.transportCost ? formatTransport(e.transportCost) : '—')

const otherText = (unit: 'ton' | 'feet', ton: number | null, feet: number | null, tonEst: boolean, feetEst: boolean) => {
  const value = unit === 'ton' ? feet : ton
  if (!value) return '—'
  const est = unit === 'ton' ? feetEst : tonEst
  return `${est ? '≈ ' : ''}${qty(value)} ${unit === 'ton' ? 'Feet' : 'TON'}${est ? ' (est.)' : ''}`
}

export function importReport(imports: TraderImport[], o: ReportOptions): PrintPayload {
  const t = importTotals(imports)
  return {
    title: 'Import Report',
    subtitle: o.rangeLabel,
    brand: o.brand,
    meta: [
      { label: 'Imports', value: String(t.count) },
      { label: 'Billed in TON', value: `${qty(t.billedTon)} TON` },
      { label: 'Billed in Feet', value: `${qty(t.billedFeet)} Feet` },
      { label: 'Paid now', value: formatCurrency(t.paid) },
    ],
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'boat', label: 'Boat' },
      { key: 'nv', label: 'NV No.' },
      { key: 'truck', label: 'Truck No.' },
      { key: 'billed', label: 'Billed quantity', align: 'right' },
      { key: 'other', label: 'Other unit' },
      { key: 'rate', label: 'Price', align: 'right' },
      { key: 'total', label: 'Total', align: 'right' },
      { key: 'paid', label: 'Paid now', align: 'right' },
    ],
    rows: imports.map((i) => ({
      date: formatDate(i.date),
      boat: i.boatName,
      nv: i.nvNo || '—',
      truck: i.truckNo || '—',
      billed: `${qty(billedQuantity(i))} ${UNIT_LABEL[i.unit]}`,
      other: otherText(i.unit, i.ton, i.feet, i.tonEstimated, i.feetEstimated),
      rate: `${formatCurrency(i.unit === 'ton' ? i.pricePerTon : i.pricePerFeet)}/${UNIT_LABEL[i.unit]}`,
      total: formatCurrency(i.total),
      paid: formatCurrency(i.paidAmount),
    })),
    totals: { date: `Total (${t.count})`, total: formatCurrency(t.value), paid: formatCurrency(t.paid) },
    footnote: [
      'Each import is priced in its billed unit only. Other-unit figures marked "est." are approximate conversions and are not added to billed quantities.',
      o.footnote,
    ].filter(Boolean).join(' '),
  }
}

export function exportReport(exports: TraderExport[], customers: Customer[], products: Product[], o: ReportOptions): PrintPayload {
  const t = exportTotals(exports)
  const customerName = new Map(customers.map((c) => [c.id, c.name]))
  const productName = new Map(products.map((p) => [p.id, p.name]))
  return {
    title: 'Export / Sales Report',
    subtitle: o.rangeLabel,
    brand: o.brand,
    meta: [
      { label: 'Invoices', value: String(t.count) },
      { label: 'Billed in TON', value: `${qty(t.billedTon)} TON` },
      { label: 'Billed in Feet', value: `${qty(t.billedFeet)} Feet` },
      { label: 'Paid at sale', value: formatCurrency(t.paidNow) },
      { label: 'Transport charged', value: formatTransport(t.transport) },
      { label: 'Grand total', value: formatCurrency(t.grand) },
    ],
    columns: [
      { key: 'invoice', label: 'Invoice' },
      { key: 'date', label: 'Date' },
      { key: 'customer', label: 'Customer' },
      { key: 'nv', label: 'NV No.' },
      { key: 'truck', label: 'Truck No.' },
      { key: 'product', label: 'Product' },
      { key: 'billed', label: 'Billed quantity', align: 'right' },
      { key: 'rate', label: 'Rate', align: 'right' },
      { key: 'amount', label: 'Amount', align: 'right' },
      { key: 'transport', label: 'Transport', align: 'right' },
      { key: 'grand', label: 'Grand total', align: 'right' },
    ],
    rows: exports.flatMap((e) =>
      e.items.map((item, index) => ({
        invoice: e.invoiceNo,
        date: formatDate(e.date),
        customer: customerName.get(e.customerId) ?? '—',
        nv: e.nvNo || '—',
        truck: e.truckNo || '—',
        product: productName.get(item.productId) ?? '—',
        billed: `${qty(billedQuantity(item))} ${UNIT_LABEL[item.unit]}`,
        rate: `${formatCurrency(item.rate)}/${UNIT_LABEL[item.unit]}`,
        amount: formatCurrency(item.lineTotal),
        // Per invoice, not per line: on its first line only, so it is never repeated or summed twice.
        transport: index === 0 ? (chargedTransport(e) ? formatTransport(chargedTransport(e)) : '—') : '',
        grand: index === 0 ? formatCurrency(exportGrandTotal(e)) : '',
      })),
    ),
    totals: { invoice: `Total (${t.count})`, amount: formatCurrency(t.value), transport: formatTransport(t.transport), grand: formatCurrency(t.grand) },
    footnote: [
      'Each line is priced in its billed unit (TON or Feet) only.',
      'Transport is charged to the customer as its own ledger entry, shown once per invoice; Grand total = Amount + Transport.',
      o.footnote,
    ].filter(Boolean).join(' '),
  }
}

export function productWiseRows(exports: TraderExport[], products: Product[]) {
  const rows = new Map<ID, { productId: ID; name: string; billedTon: number; billedFeet: number; amount: number; lines: number }>()
  for (const e of exports) {
    for (const item of e.items) {
      const row = rows.get(item.productId) ?? {
        productId: item.productId,
        name: products.find((p) => p.id === item.productId)?.name ?? '—',
        billedTon: 0,
        billedFeet: 0,
        amount: 0,
        lines: 0,
      }
      if (item.unit === 'ton') row.billedTon += item.ton ?? 0
      else row.billedFeet += item.feet ?? 0
      row.amount += item.lineTotal
      row.lines += 1
      rows.set(item.productId, row)
    }
  }
  return [...rows.values()].sort((a, b) => b.amount - a.amount)
}

export function productWiseReport(exports: TraderExport[], products: Product[], o: ReportOptions): PrintPayload {
  const rows = productWiseRows(exports, products)
  return {
    title: 'Product-wise Sales',
    subtitle: o.rangeLabel,
    brand: o.brand,
    columns: [
      { key: 'product', label: 'Product' },
      { key: 'ton', label: 'Sold in TON', align: 'right' },
      { key: 'feet', label: 'Sold in Feet', align: 'right' },
      { key: 'amount', label: 'Amount', align: 'right' },
    ],
    rows: rows.map((r) => ({ product: r.name, ton: qty(r.billedTon), feet: qty(r.billedFeet), amount: formatCurrency(r.amount) })),
    totals: {
      product: 'Total',
      ton: qty(rows.reduce((s, r) => s + r.billedTon, 0)),
      feet: qty(rows.reduce((s, r) => s + r.billedFeet, 0)),
      amount: formatCurrency(rows.reduce((s, r) => s + r.amount, 0)),
    },
    footnote: ['TON and Feet columns are billed quantities and are never converted into each other.', o.footnote].filter(Boolean).join(' '),
  }
}

export function customerWiseRows(exports: TraderExport[], customers: Customer[], ledger: CustomerTransaction[]) {
  const dues = customerDues(customers, ledger)
  return customers
    .map((c) => {
      const mine = exports.filter((e) => e.customerId === c.id)
      return {
        customerId: c.id,
        name: c.name,
        invoices: mine.length,
        amount: mine.reduce((s, e) => s + e.total, 0),
        /** Transportation charged on these invoices (their own ledger debits). */
        transport: money2(mine.reduce((s, e) => s + chargedTransport(e), 0)),
        paidNow: mine.reduce((s, e) => s + e.paidAmount, 0),
        due: dues.get(c.id) ?? 0,
      }
    })
    .filter((r) => r.invoices > 0 || r.due !== 0)
    .sort((a, b) => b.amount - a.amount)
}

export function customerWiseReport(exports: TraderExport[], customers: Customer[], ledger: CustomerTransaction[], o: ReportOptions): PrintPayload {
  const rows = customerWiseRows(exports, customers, ledger)
  return {
    title: 'Customer-wise Sales',
    subtitle: o.rangeLabel,
    brand: o.brand,
    columns: [
      { key: 'customer', label: 'Customer' },
      { key: 'invoices', label: 'Invoices', align: 'right' },
      { key: 'amount', label: 'Sales', align: 'right' },
      { key: 'transport', label: 'Transport', align: 'right' },
      { key: 'paid', label: 'Paid at sale', align: 'right' },
      { key: 'due', label: 'Current due', align: 'right' },
    ],
    rows: rows.map((r) => ({
      customer: r.name,
      invoices: String(r.invoices),
      amount: formatCurrency(r.amount),
      transport: r.transport ? formatTransport(r.transport) : '—',
      paid: formatCurrency(r.paidNow),
      due: formatCurrency(r.due),
    })),
    totals: {
      customer: 'Total',
      invoices: String(rows.reduce((s, r) => s + r.invoices, 0)),
      amount: formatCurrency(rows.reduce((s, r) => s + r.amount, 0)),
      transport: formatTransport(money2(rows.reduce((s, r) => s + r.transport, 0))),
      paid: formatCurrency(rows.reduce((s, r) => s + r.paidNow, 0)),
      due: formatCurrency(rows.reduce((s, r) => s + r.due, 0)),
    },
    footnote: ['"Current due" is the customer\'s whole balance today, including later payments.', o.footnote].filter(Boolean).join(' '),
  }
}

/** A single export invoice for the customer. */
export function invoicePayload(e: TraderExport, customer: Customer | undefined, products: Product[], o: Omit<ReportOptions, 'rangeLabel'>): PrintPayload {
  const productName = new Map(products.map((p) => [p.id, p.name]))
  // Charged transportation is its own line and the invoice closes on the grand total.
  const transport = chargedTransport(e)
  const due = exportGrandTotal(e)
  return {
    title: `Invoice ${e.invoiceNo}`,
    subtitle: customer?.name,
    brand: o.brand,
    meta: [
      { label: 'Date', value: formatDate(e.date) },
      { label: 'NV No.', value: e.nvNo || '—' },
      { label: 'Truck No.', value: e.truckNo || '—' },
      // Recorded but not charged (saved before transportation was charged): not part of the total below.
      ...(e.transportCost && !transport ? [{ label: 'Transport cost', value: formatTransport(e.transportCost) }] : []),
      ...(customer?.phone ? [{ label: 'Phone', value: customer.phone }] : []),
    ],
    columns: [
      { key: 'product', label: 'Product' },
      { key: 'qty', label: 'Quantity', align: 'right' },
      { key: 'rate', label: 'Rate', align: 'right' },
      { key: 'amount', label: 'Amount', align: 'right' },
    ],
    rows: [
      ...e.items.map((item) => ({
        product: productName.get(item.productId) ?? '—',
        qty: `${qty(billedQuantity(item))} ${UNIT_LABEL[item.unit]}`,
        rate: `${formatCurrency(item.rate)}/${UNIT_LABEL[item.unit]}`,
        amount: formatCurrency(item.lineTotal),
      })),
      ...(transport ? [{ product: 'Transportation cost', qty: '', rate: '', amount: formatTransport(transport) }] : []),
    ],
    totals: { product: transport ? 'Grand total' : 'Total', amount: formatCurrency(due) },
    footnote: [
      e.paidAmount > 0 ? `Paid at sale: ${formatCurrency(e.paidAmount)} · Balance: ${formatCurrency(due - e.paidAmount)}` : `Amount due: ${formatCurrency(due)}`,
      e.transportCost && !transport ? 'Transport cost is shown separately and is not included in the total.' : undefined,
      e.notes ?? undefined,
      o.footnote,
    ].filter(Boolean).join(' — '),
  }
}
