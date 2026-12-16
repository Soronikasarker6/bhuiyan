import type { PrintPayload } from '@/features/reports/PrintSheet'
import type { ID, SaleItemRow, SaleSummary } from '@/types'
import { formatCurrency, formatDate, formatNumber, formatTons, formatTransportCost } from '@/utils/format'
import { SALE_STATUS_LABEL } from '@/constants/saleStatus'
import { isRawMaterialSale, isReversedSale, SALE_TYPE_LABEL, saleTypeOf, standingSales } from '@/utils/sales'

/**
 * The Sales page's register export (CSV + PDF) and its product-aware totals.
 *
 * Kept free of React so every corner case can be unit-tested: multi-product
 * invoices, reversed sales, raw material sales (no bags), and the
 * confidential Rate/Ton.
 *
 * The rule that shapes all of it: one invoice can carry several products,
 * so "sales of product X" is a set of invoice LINES, not invoices. Tons,
 * bags and amounts are summed from matching lines only. Paid and Due belong
 * to the whole invoice and cannot be split between its products, so they
 * are always whole-invoice figures, and `mixedInvoices` says when that
 * includes other products.
 *
 * Transport cost is a whole-invoice figure too, and is never part of Amount:
 * it is printed once per invoice (on its first row) and totalled once.
 */

/** One register row: an invoice line (or a bare invoice with no lines). */
export interface SalesRegisterLine {
  sale: SaleSummary
  item: SaleItemRow | null
}

/** One row per invoice line, limited to the product when one is chosen. */
export function salesRegisterLines(sales: SaleSummary[], productId?: ID): SalesRegisterLine[] {
  const lines: SalesRegisterLine[] = []
  for (const sale of sales) {
    const items = productId ? sale.items.filter((item) => item.productId === productId) : sale.items
    if (items.length === 0) {
      // A sale with no lines at all is still a sale on the register — but
      // with a product chosen, a sale without that product is not listed.
      if (!productId && sale.items.length === 0) lines.push({ sale, item: null })
      continue
    }
    for (const item of items) lines.push({ sale, item })
  }
  return lines
}

/** Bags only exist for finished (bagged) product lines; raw material is sold by weight. */
function lineBags(line: SalesRegisterLine): number | null {
  if (!line.item || isRawMaterialSale(line.sale) || !line.item.meshSizeId) return null
  return line.item.bags
}

export interface SalesRegisterTotals {
  /** Standing (not reversed) invoices in the selection. */
  invoices: number
  /** Billable TON, bags and amount — the chosen product's lines only, when one is chosen. */
  ton: number
  bags: number
  amount: number
  /** Whole-invoice figures for the standing invoices. */
  paid: number
  due: number
  /** Whole-invoice transport cost of the standing invoices — not part of `amount`. */
  transport: number
  /** Standing invoices that also contain products other than the chosen one. */
  mixedInvoices: number
}

/** Totals for `sales` (already filtered, product included). Reversed sales are never counted. */
export function salesRegisterTotals(sales: SaleSummary[], productId?: ID): SalesRegisterTotals {
  const standing = standingSales(sales)
  const lines = salesRegisterLines(standing, productId)

  return {
    invoices: standing.length,
    ton: lines.reduce((sum, line) => sum + (line.item?.weightTon ?? 0), 0),
    bags: lines.reduce((sum, line) => sum + (lineBags(line) ?? 0), 0),
    amount: lines.reduce((sum, line) => sum + (line.item?.amount ?? 0), 0),
    paid: standing.reduce((sum, sale) => sum + sale.amountPaid, 0),
    due: standing.reduce((sum, sale) => sum + sale.amountDue, 0),
    transport: standing.reduce((sum, sale) => sum + (sale.transportCost ?? 0), 0),
    mixedInvoices: productId
      ? standing.filter((sale) => sale.items.some((item) => item.productId !== productId)).length
      : 0,
  }
}

export interface SalesRegisterOptions {
  /** Already filtered by date, customer, sale type and product. */
  sales: SaleSummary[]
  productId?: ID
  productName?: string
  /** SALES_RATE_VIEW — Rate/Ton is confidential and only exported to those who may see it on screen. */
  canViewRate: boolean
  /** e.g. "1 Dec 2026 – 4 Dec 2026", or "All dates". */
  rangeLabel: string
  /** The other active filters, printed so a filed copy says what it covers. */
  filters?: Array<{ label: string; value: string }>
}

export function salesRegisterPayload(options: SalesRegisterOptions): PrintPayload {
  const { sales, productId, productName, canViewRate, rangeLabel, filters = [] } = options
  const totals = salesRegisterTotals(sales, productId)
  const lines = salesRegisterLines(sales, productId)

  const columns: PrintPayload['columns'] = [
    { key: 'invoice', label: 'Invoice' },
    { key: 'date', label: 'Date' },
    { key: 'customer', label: 'Customer' },
    { key: 'type', label: 'Type' },
    { key: 'truck', label: 'Truck' },
    { key: 'product', label: 'Product' },
    { key: 'mesh', label: 'Mesh / Size' },
    { key: 'bags', label: 'Bags', align: 'right' },
    { key: 'ton', label: 'Billable TON', align: 'right' },
    ...(canViewRate ? [{ key: 'rate', label: 'Rate / Ton', align: 'right' as const }] : []),
    { key: 'amount', label: 'Amount', align: 'right' },
    { key: 'transport', label: 'Transport', align: 'right' },
    { key: 'status', label: 'Status' },
  ]

  const rows = lines.map(({ sale, item }, index) => {
    const bags = lineBags({ sale, item })
    // Per invoice, not per line: on the invoice's first row only, so it is never repeated or summed twice.
    const firstOfInvoice = index === 0 || lines[index - 1]!.sale.id !== sale.id
    return {
      invoice: sale.invoiceNo,
      date: formatDate(sale.date),
      customer: sale.customerName,
      type: SALE_TYPE_LABEL[saleTypeOf(sale)],
      truck: sale.truckNo || '—',
      product: item?.productName ?? '—',
      mesh: item && item.meshSizeName ? item.meshSizeName : '—',
      bags: bags === null ? '—' : formatNumber(bags),
      ton: item ? formatTons(item.weightTon) : '—',
      ...(canViewRate ? { rate: item ? formatCurrency(item.ratePerTon) : '—' } : {}),
      amount: item ? formatCurrency(item.amount) : '—',
      transport: firstOfInvoice ? (sale.transportCost ? formatTransportCost(sale.transportCost) : '—') : '',
      // Reversed rows stay listed (as history) but are excluded from every total.
      status: isReversedSale(sale) ? 'Reversed (not counted)' : SALE_STATUS_LABEL[sale.status],
    }
  })

  const paidLabel = productId && totals.mixedInvoices > 0
    ? `Total paid / due (whole invoices — ${totals.mixedInvoices} also contain other products)`
    : 'Total paid / due'

  return {
    title: productName ? `${productName} — Sales Register` : 'Sales Register',
    subtitle: rangeLabel,
    meta: [
      ...filters,
      ...(productName ? [{ label: 'Product', value: productName }] : []),
      { label: 'Invoices', value: String(totals.invoices) },
      { label: paidLabel, value: `${formatCurrency(totals.paid)} / ${formatCurrency(totals.due)}` },
      ...(sales.some((sale) => sale.transportCost)
        ? [{ label: 'Transport cost (not in Amount)', value: formatTransportCost(totals.transport) }]
        : []),
    ],
    columns,
    rows,
    totals: {
      invoice: `Total (${totals.invoices})`,
      bags: formatNumber(totals.bags),
      ton: formatTons(totals.ton),
      amount: formatCurrency(totals.amount),
      transport: formatTransportCost(totals.transport),
    },
    footnote: [
      sales.some(isReversedSale) ? 'Reversed invoices are listed for the record but are not counted in any total.' : null,
      sales.some((sale) => sale.transportCost) ? 'Transport cost is shown once per invoice and is not included in Amount.' : null,
    ].filter(Boolean).join(' ') || undefined,
  }
}
