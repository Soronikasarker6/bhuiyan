import type {
  Customer,
  CustomerTransaction,
  ID,
  ISODate,
  MeshSize,
  PaymentStatus,
  Product,
  RawMaterialSaleMovement,
  Sale,
  SaleItem,
  SaleItemRow,
  SaleSummary,
  SaleType,
} from '@/types'
import { bagKgOf, meshSizeNameOf, productNameOf } from './products'
import { allocateCreditByCustomer, customerNameOf } from './customerLedger'
import { isWithin } from './format'
import { kgToTons } from './imports'
import { compareCreated } from './id'

/**
 * Sales.
 *
 * A sale is a header (customer, date, truck) plus one or more items (product,
 * mesh size, bags, rate). A customer buying two products in one visit is
 * one invoice with two items — never two invoices, and never a page per
 * product. Every figure below is computed from the header and its items;
 * nothing here is a second source of truth for an amount already on a line.
 *
 *     Calculated Ton = Bags × Bag Weight (kg) / 1000
 *     Weight (Ton)   = actualWeightTon ?? Calculated Ton   (the billable figure)
 *     Amount         = Weight (Ton) × Rate / Ton
 *
 * Bags is the figure a person actually counts and the figure stock is
 * deducted by — that part is untouched by any of this. Weight starts as a
 * calculation from bags, but real bags are rarely exactly their configured
 * weight, so the truck/weighbridge's actual reading (`actualWeightTon`) can
 * override it; amount always follows whichever weight is actually billable,
 * never the theoretical one.
 *
 * A raw material sale (`saleType: 'raw_material'`) is the same header with
 * one line that has no mesh and no bags: its billable weight is the net
 * weight entered at billing, which the server writes onto the line as
 * `actualWeightTon`. Every amount, ledger and report figure below
 * therefore reads it exactly like any other line.
 */

/** Old rows (recorded before sale types existed) carry no type — they are all finished-product sales. */
export function saleTypeOf(sale: Pick<Sale, 'saleType'>): SaleType {
  return sale.saleType ?? 'finished_product'
}

export function isRawMaterialSale(sale: Pick<Sale, 'saleType'>): boolean {
  return saleTypeOf(sale) === 'raw_material'
}

/** Cancelled by an Admin reversal — kept as history, but no longer a sale that stands. */
export function isReversedSale(sale: Pick<Sale, 'reversedOn'>): boolean {
  return Boolean(sale.reversedOn)
}

/**
 * The sales that still stand — reversed ones dropped. What every total,
 * aggregate and chart sums, so a reversed invoice is listed (as Reversed)
 * but never counted.
 */
export function standingSales<T extends Pick<Sale, 'reversedOn'>>(sales: T[]): T[] {
  return sales.filter((s) => !isReversedSale(s))
}

export const SALE_TYPE_LABEL: Record<SaleType, string> = {
  finished_product: 'Finished product',
  raw_material: 'Raw material',
}

/** A raw material line's "mesh" column — it has none, it is sold loose by weight. */
export const RAW_MATERIAL_MESH_LABEL = 'Loose (raw)'

/**
 * Every raw material sale as a raw-stock movement — what `utils/rawMaterial.ts`
 * subtracts alongside production and wastage. Kept apart from both: raw
 * material sold is never production consumption.
 *
 * A reversed sale adds a second, negative movement on its reversal date: the
 * tons come back in whichever cycle is open then, never in the original
 * (possibly closed) one. Mirrors InventoryService::rawSaleLines().
 */
export function rawMaterialSaleMovements(sales: Sale[], saleItems: SaleItem[]): RawMaterialSaleMovement[] {
  const rawSales = new Map(sales.filter(isRawMaterialSale).map((s) => [s.id, s]))
  return saleItems.flatMap((item) => {
    const sale = rawSales.get(item.saleId)
    if (!sale) return []
    const ton = Number(item.actualWeightTon) || 0
    const sold = { saleId: sale.id, productId: item.productId, date: sale.date, ton }
    return sale.reversedOn ? [sold, { ...sold, date: sale.reversedOn, ton: -ton }] : [sold]
  })
}

/**
 * Every finished-product sale line as a movement of its final billable TON —
 * the edited Actual TON when one was entered at invoicing, else bags × bag
 * weight; the same figure the invoice and the Sales Report bill. This is what
 * the Raw Product Balance subtracts for finished sales. Finished sales are
 * corrected by edit or delete, never reversed, so each live line counts once.
 * Mirrors InventoryService::finishedSaleTon().
 */
export function finishedSaleMovements(sales: Sale[], saleItems: SaleItem[], meshSizes: MeshSize[]): RawMaterialSaleMovement[] {
  const finished = new Map(sales.filter((s) => !isRawMaterialSale(s)).map((s) => [s.id, s]))
  return saleItems.flatMap((item) => {
    const sale = finished.get(item.saleId)
    if (!sale) return []
    const calculated = saleItemWeightTon(item.bags, item.meshSizeId ? bagKgOf(meshSizes, item.meshSizeId) : 0)
    return [{
      saleId: sale.id,
      productId: item.productId,
      date: sale.date,
      ton: billableWeightTon(calculated, item.actualWeightTon),
      bagTon: calculated,
    }]
  })
}

/** The theoretical weight from bag count alone — never what gets billed once an actual reading exists. */
export function saleItemWeightTon(bags: number, bagKg: number): number {
  return kgToTons((Number(bags) || 0) * (Number(bagKg) || 0))
}

/** `actualWeightTon` if a positive one was entered, else the calculated figure — what actually gets billed. */
export function billableWeightTon(calculatedWeightTon: number, actualWeightTon?: number): number {
  const actual = Number(actualWeightTon)
  return actual > 0 ? actual : calculatedWeightTon
}

export function saleItemAmount(weightTon: number, ratePerTon: number): number {
  return (Number(weightTon) || 0) * (Number(ratePerTon) || 0)
}

export function itemsForSale(saleItems: SaleItem[], saleId: ID): SaleItem[] {
  return saleItems.filter((i) => i.saleId === saleId)
}

export function buildSaleItemRows(
  items: SaleItem[],
  products: Product[],
  meshSizes: MeshSize[],
): SaleItemRow[] {
  return items.map((item) => {
    // A raw material line has no mesh: no bag weight, and its billable
    // weight is the net weight already on `actualWeightTon`.
    const bagKg = item.meshSizeId ? bagKgOf(meshSizes, item.meshSizeId) : 0
    const calculatedWeightTon = item.meshSizeId ? saleItemWeightTon(item.bags, bagKg) : Number(item.actualWeightTon) || 0
    const weightTon = billableWeightTon(calculatedWeightTon, item.actualWeightTon)

    return {
      ...item,
      productName: productNameOf(products, item.productId),
      meshSizeName: item.meshSizeId ? meshSizeNameOf(meshSizes, item.meshSizeId) : RAW_MATERIAL_MESH_LABEL,
      bagKg,
      calculatedWeightTon,
      weightTon,
      // Prefer the server-computed amount — it stays correct even when
      // `ratePerTon` is withheld from the payload for confidentiality.
      amount: item.amount ?? saleItemAmount(weightTon, item.ratePerTon ?? 0),
    }
  })
}

export function itemsTotal(rows: Array<{ amount: number }>): number {
  return rows.reduce((sum, r) => sum + r.amount, 0)
}

export function itemsWeightTotal(rows: Array<{ weightTon: number }>): number {
  return rows.reduce((sum, r) => sum + (Number(r.weightTon) || 0), 0)
}

export function itemsBagsTotal(rows: Array<{ bags: number }>): number {
  return rows.reduce((sum, r) => sum + (Number(r.bags) || 0), 0)
}

export function saleAmountDue(totalAmount: number, amountPaid: number): number {
  return Math.max(0, totalAmount - amountPaid)
}

/** Half a paisa — below this, a difference is float noise, not money. */
const EPSILON = 0.005

/**
 * An invoice's payment status.
 *
 * What has been paid against an invoice comes from
 * `allocateCustomerCredit()` — the one place that decides which credits
 * settle which charges — never from a second sum taken here. This function
 * only names the result.
 *
 * `coveredByAdvance` separates the two ways credit reaches an invoice: money
 * received against it, versus credit the customer was already holding when it
 * was raised. That distinction decides both ends of the scale.
 *
 * Settled in full: 'advance' when the customer's existing credit covered it,
 * 'paid' when money came in for it.
 *
 * Still owing: only money received *for this invoice* makes it part-paid. An
 * advance that covers a slice and leaves a remainder is still a Due invoice —
 * nobody has paid anything toward it, the account simply happened to be ahead.
 */
export function paymentStatusOf(
  totalAmount: number,
  amountPaid: number,
  coveredByAdvance = 0,
): PaymentStatus {
  if (totalAmount > 0 && amountPaid >= totalAmount - EPSILON) {
    return coveredByAdvance > EPSILON ? 'advance' : 'paid'
  }

  return amountPaid - coveredByAdvance > EPSILON ? 'partial' : 'due'
}

function chronological(a: Sale, b: Sale): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  return a.id < b.id ? -1 : 1
}

/** Every sale, newest first, with its items, totals and payment status resolved. */
export function buildSaleSummaries(
  sales: Sale[],
  saleItems: SaleItem[],
  products: Product[],
  meshSizes: MeshSize[],
  customers: Customer[],
  customerTransactions: CustomerTransaction[],
): SaleSummary[] {
  // One walk of the ledger for every customer, rather than one scan per
  // invoice — and, more importantly, one place that decides what has settled
  // what, shared with the customer balance every other screen shows.
  const settlements = allocateCreditByCustomer(customerTransactions)

  return [...sales]
    .sort(chronological)
    .reverse()
    .map((sale) => {
      const items = buildSaleItemRows(itemsForSale(saleItems, sale.id), products, meshSizes)
      const totalAmount = itemsTotal(items)

      const settlement = settlements.get(sale.customerId)

      // A reversed sale is settled by its own reversal credit — neither owed
      // nor "paid". It shows only the money actually taken with it at sale
      // (now the customer's advance), mirroring SaleController::present().
      if (isReversedSale(sale)) {
        return {
          ...sale,
          customerName: customerNameOf(customers, sale.customerId),
          items,
          totalAmount,
          totalWeightTon: itemsWeightTotal(items),
          amountPaid: Math.min(totalAmount, sale.paidAtSale),
          amountDue: 0,
          coveredByAdvance: 0,
          status: 'reversed' as const,
        }
      }

      const amountPaid = Math.min(totalAmount, settlement?.paidBySale.get(sale.id) ?? 0)
      const coveredByAdvance = settlement?.advanceBySale.get(sale.id) ?? 0
      const amountDue = saleAmountDue(totalAmount, amountPaid)

      return {
        ...sale,
        customerName: customerNameOf(customers, sale.customerId),
        items,
        totalAmount,
        totalWeightTon: itemsWeightTotal(items),
        amountPaid,
        amountDue,
        coveredByAdvance,
        status: paymentStatusOf(totalAmount, amountPaid, coveredByAdvance),
      }
    })
}

/** "INV-2026-001" — sequential within the year, never reused. */
export function nextInvoiceNo(sales: Sale[], year: number): string {
  const prefix = `INV-${year}-`
  const max = sales
    .map((s) => s.invoiceNo)
    .filter((no) => no.startsWith(prefix))
    .map((no) => Number(no.slice(prefix.length)))
    .filter((n) => Number.isFinite(n))
    .reduce((m, n) => Math.max(m, n), 0)

  return `${prefix}${String(max + 1).padStart(3, '0')}`
}

/**
 * The linked ledger rows a new sale writes.
 *
 * A sale always debits the customer's account for its full amount. If
 * anything was collected at the moment of sale, a linked payment credit is
 * written in the same call — the same "linked pair, written together" idiom
 * the cash ledger uses for transfers (`buildTransferLegs`), so a sale can
 * never exist without its debit being recorded, and a same-moment payment can
 * never exist without the invoice it belongs to.
 */
export function buildSaleTransactions(params: {
  sale: Sale
  totalAmount: number
  paymentReference: string
}): CustomerTransaction[] {
  const { sale, totalAmount, paymentReference } = params

  const rows: CustomerTransaction[] = [
    {
      id: `${sale.id}-sale`,
      customerId: sale.customerId,
      date: sale.date,
      type: 'sale',
      reference: sale.invoiceNo,
      description: `Sale — ${sale.invoiceNo}`,
      debit: totalAmount,
      credit: 0,
      referenceSaleId: sale.id,
      createdAt: sale.createdAt,
    },
  ]

  if (sale.paidAtSale > 0) {
    rows.push({
      id: `${sale.id}-payment`,
      customerId: sale.customerId,
      date: sale.date,
      type: 'payment',
      reference: paymentReference,
      description: `Payment at sale — ${sale.invoiceNo}`,
      debit: 0,
      credit: sale.paidAtSale,
      referenceSaleId: sale.id,
      // One millisecond after the sale's own timestamp, never equal to it —
      // the ledger sorts by (date, createdAt, id), and an equal createdAt
      // would fall back to comparing "…-payment" against "…-sale" as plain
      // strings, which can place the payment before the debit it settles
      // and show a nonsensical mid-ledger balance. The invoice is raised,
      // then the same-moment payment is applied against it; this is what
      // keeps that always true regardless of how the ids happen to compare.
      createdAt: new Date(new Date(sale.createdAt).getTime() + 1).toISOString(),
    })
  }

  return rows
}

// ---------------------------------------------------------------- reporting

export interface SaleFilters {
  from?: string
  to?: string
  customerId?: ID
  productId?: ID
  meshSizeId?: ID
  truckNo?: string
  saleType?: SaleType
  status?: PaymentStatus
  search?: string
}

export function filterSaleSummaries(sales: SaleSummary[], filters: SaleFilters = {}): SaleSummary[] {
  const needle = filters.search?.trim().toLowerCase()

  return sales.filter((sale) => {
    if (!isWithin(sale.date, filters.from, filters.to)) return false
    if (filters.customerId && sale.customerId !== filters.customerId) return false
    if (filters.status && sale.status !== filters.status) return false
    if (filters.truckNo && sale.truckNo !== filters.truckNo) return false
    if (filters.saleType && saleTypeOf(sale) !== filters.saleType) return false
    if (filters.productId && !sale.items.some((i) => i.productId === filters.productId)) return false
    if (filters.meshSizeId && !sale.items.some((i) => i.meshSizeId === filters.meshSizeId)) return false

    if (needle) {
      const haystack = [sale.invoiceNo, sale.customerName, sale.truckNo ?? '', sale.notes ?? '']
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(needle)) return false
    }

    return true
  })
}

/** Sales revenue and count per month for a year, for charts. */
export function monthlySalesSeries(
  sales: SaleSummary[],
  year: number,
): Array<{ monthIndex: number; amount: number; count: number }> {
  const series = Array.from({ length: 12 }, (_, monthIndex) => ({ monthIndex, amount: 0, count: 0 }))

  for (const sale of sales) {
    const [y, m] = sale.date.split('-').map(Number)
    if (y !== year || !m) continue

    const bucket = series[m - 1]
    if (!bucket) continue

    bucket.amount += sale.totalAmount
    bucket.count += 1
  }

  return series
}

/** Sales revenue per product, biggest first — "product-wise sales". */
export function salesByProduct(
  sales: SaleSummary[],
): Array<{ productId: ID; productName: string; amount: number; weightTon: number }> {
  const totals = new Map<ID, { productName: string; amount: number; weightTon: number }>()

  for (const sale of sales) {
    for (const item of sale.items) {
      const existing = totals.get(item.productId) ?? {
        productName: item.productName,
        amount: 0,
        weightTon: 0,
      }
      existing.amount += item.amount
      existing.weightTon += item.weightTon
      totals.set(item.productId, existing)
    }
  }

  return [...totals.entries()]
    .map(([productId, v]) => ({ productId, ...v }))
    .sort((a, b) => b.amount - a.amount)
}

/** Sales revenue per customer, biggest first — "customer-wise sales" (§6: invoices, TON, amount, paid, due — together with whatever date/customer filter narrowed `sales` first). */
export function salesByCustomer(
  sales: SaleSummary[],
): Array<{ customerId: ID; customerName: string; amount: number; count: number; weightTon: number; paid: number; due: number }> {
  const totals = new Map<ID, { customerName: string; amount: number; count: number; weightTon: number; paid: number; due: number }>()

  for (const sale of sales) {
    const existing = totals.get(sale.customerId) ?? {
      customerName: sale.customerName,
      amount: 0,
      count: 0,
      weightTon: 0,
      paid: 0,
      due: 0,
    }
    existing.amount += sale.totalAmount
    existing.count += 1
    existing.weightTon += sale.totalWeightTon
    existing.paid += sale.amountPaid
    existing.due += sale.amountDue
    totals.set(sale.customerId, existing)
  }

  return [...totals.entries()]
    .map(([customerId, v]) => ({ customerId, ...v }))
    .sort((a, b) => b.amount - a.amount)
}

/**
 * A sale's net weight as recorded at billing, in kg: the sum of its lines'
 * stored Actual / Billable Ton (`actualWeightTon`) — the same figure every
 * invoice, the customer ledger, stock and COGS already use, so the report can
 * never disagree with what was billed.
 *
 * Undefined when any line has no stored weight (an older line billed straight
 * from bags × bag weight): that sale shows "—" rather than an estimate.
 */
export function saleBilledNetKg(sale: { items: Array<Pick<SaleItem, 'actualWeightTon'>> }): number | undefined {
  if (sale.items.length === 0) return undefined
  let tons = 0
  for (const item of sale.items) {
    const actual = Number(item.actualWeightTon)
    if (item.actualWeightTon === undefined || item.actualWeightTon === null || !(actual > 0)) return undefined
    tons += actual
  }
  return Math.round(tons * 1000 * 100) / 100
}

/**
 * One row of the truck-wise weight report — the same shape for both sale
 * types, so one builder, one set of columns and one totals rule serve the
 * Truck-wise Sales report and the Raw Material Sales report alike.
 *
 * One row per *sale*: its lines' billed weights are summed once, so a sale
 * with several items is never counted twice.
 */
export interface TruckWeightRow {
  saleId: ID
  date: ISODate
  invoiceNo: string
  customerName: string
  truckNo?: string
  saleType: SaleType
  /** Product / material names, de-duplicated across the sale's items. */
  productLabel: string
  /** Net weight as recorded at billing — undefined (shown "—") when not stored. */
  netKg?: number
  netTon?: number
  reversed: boolean
}

export function truckWeightRows(sales: SaleSummary[]): TruckWeightRow[] {
  return sales.map((sale) => {
    const netKg = saleBilledNetKg(sale)
    return {
      saleId: sale.id,
      date: sale.date,
      invoiceNo: sale.invoiceNo,
      customerName: sale.customerName,
      truckNo: sale.truckNo?.trim() || undefined,
      saleType: saleTypeOf(sale),
      productLabel: [...new Set(sale.items.map((i) => i.productName))].join(', ') || '—',
      netKg,
      netTon: netKg === undefined ? undefined : kgToTons(netKg),
      reversed: isReversedSale(sale),
    }
  })
}

export interface TruckWeightTotals {
  rowCount: number
  /** Rows with a stored net weight — the only ones the totals sum. */
  weighedCount: number
  netKg?: number
  netTon?: number
}

/** Totals over rows with a stored net weight. Undefined (shown "—") when none has one — never 0. */
export function truckWeightTotals(rows: TruckWeightRow[]): TruckWeightTotals {
  const weighed = rows.filter((r) => r.netKg !== undefined)
  if (weighed.length === 0) return { rowCount: rows.length, weighedCount: 0 }
  const netKg = Math.round(weighed.reduce((t, r) => t + (r.netKg ?? 0), 0) * 100) / 100
  return { rowCount: rows.length, weighedCount: weighed.length, netKg, netTon: kgToTons(netKg) }
}

/** Sales revenue per mesh size, biggest first — "mesh-wise sales". */
export function salesByMeshSize(
  sales: SaleSummary[],
): Array<{ meshSizeName: string; bags: number; amount: number; weightTon: number }> {
  const totals = new Map<string, { bags: number; amount: number; weightTon: number }>()

  for (const sale of sales) {
    for (const item of sale.items) {
      // Raw material lines carry no mesh — they are not mesh-wise sales.
      if (!item.meshSizeId) continue
      const key = item.meshSizeName
      const existing = totals.get(key) ?? { bags: 0, amount: 0, weightTon: 0 }
      existing.bags += Number(item.bags) || 0
      existing.amount += item.amount
      existing.weightTon += item.weightTon
      totals.set(key, existing)
    }
  }

  return [...totals.entries()]
    .map(([meshSizeName, v]) => ({ meshSizeName, ...v }))
    .sort((a, b) => b.amount - a.amount)
}

/** A blank optional number input — `''`, null or undefined all mean "not entered". */
function isBlankKg(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

export type WeighbridgeCheck =
  | { status: 'blank' }
  | { status: 'ok'; netKg: number }
  | { status: 'invalid'; field: 'grossWeightKg' | 'tareWeightKg'; message: string }

/**
 * Optional gross/tare on a raw material sale. Both blank is fine (net weight
 * is entered directly). One without the other, a negative reading, or a tare
 * that is not lighter than the gross is reported — never silently turned
 * into a net. `netKg` is only a suggestion for the editable Net Weight field;
 * the final net weight, not this, is what gets billed and deducted.
 */
export function checkWeighbridge(gross: unknown, tare: unknown): WeighbridgeCheck {
  const hasGross = !isBlankKg(gross)
  const hasTare = !isBlankKg(tare)
  if (!hasGross && !hasTare) return { status: 'blank' }

  const g = Number(gross)
  const t = Number(tare)
  if (hasGross && (!Number.isFinite(g) || g < 0)) return { status: 'invalid', field: 'grossWeightKg', message: 'Gross weight cannot be negative.' }
  if (hasTare && (!Number.isFinite(t) || t < 0)) return { status: 'invalid', field: 'tareWeightKg', message: 'Tare weight cannot be negative.' }
  if (!hasTare) return { status: 'invalid', field: 'tareWeightKg', message: 'Enter the tare weight too, or clear the gross weight.' }
  if (!hasGross) return { status: 'invalid', field: 'grossWeightKg', message: 'Enter the gross weight too, or clear the tare weight.' }
  if (g <= t) return { status: 'invalid', field: 'grossWeightKg', message: 'Gross weight must be more than tare weight.' }
  return { status: 'ok', netKg: Math.round((g - t) * 100) / 100 }
}

/** The optional kg value to send/store: a number, or undefined when left blank. */
export function optionalKg(value: unknown): number | undefined {
  return isBlankKg(value) ? undefined : Number(value)
}

/**
 * An optional sale amount (transport cost) to send: a number, or null when
 * left blank — null clears a value saved earlier.
 */
export function optionalAmount(value: unknown): number | null {
  if (isBlankKg(value)) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** A sale's business date (YYYY-MM-DD) as a number, so dates compare as dates rather than as text. */
function saleDateValue(date: string): number {
  const value = Date.parse(date.length === 10 ? `${date}T00:00:00Z` : date)
  return Number.isNaN(value) ? 0 : value
}

/**
 * Oldest → newest by sale date; sales on the same day by creation order
 * (createdAt, then id). The Sales register shows it reversed — latest date
 * first, and within a day the most recently created first — so the order is
 * the same on every load, refresh and page.
 */
export function compareSalesByDate(
  a: { id: string; date: string; createdAt?: string },
  b: { id: string; date: string; createdAt?: string },
): number {
  return saleDateValue(a.date) - saleDateValue(b.date) || compareCreated(a, b)
}
