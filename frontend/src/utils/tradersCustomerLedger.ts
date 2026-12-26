import type { PrintPayload } from '@/features/reports/PrintSheet'
import type { Account, Customer, CustomerTransaction, CustomerTxnType, ID, Product, TraderExport, TraderMoneyReceipt } from '@/types'
import { balanceSummary } from '@/utils/amountInWords'
import { balanceStatusOf, customerPartyPrint } from '@/utils/customerLedger'
import { formatCurrency, formatCurrencyExact, formatDate } from '@/utils/format'
import { billedQuantity, UNIT_LABEL } from '@/utils/tonFeet'
import { inRange, qty } from '@/utils/tradersReports'

/**
 * Bhuiyan Traders — one customer's detailed ledger.
 *
 * Built only from the customer's live ledger rows: the rows the backend keeps
 * and sends. Voided rows (a cancelled invoice with its transportation and
 * paid-now payment, a cancelled or bounced money receipt with its transport
 * charge, a transportation cost that was removed) are never sent, so they
 * neither appear nor count here. The existing accounting rules are unchanged.
 *
 * Every figure follows the backend's CustomerLedgerService:
 *  - rows in date, then recorded time, then id order; the running balance
 *    adds debit − credit (positive = due, negative = advance);
 *  - total sales = sale debits − sale-reversal credits (transportation is
 *    never a sale);
 *  - total payments = payment credits.
 * Classifying a row only names it and adds the details of the invoice or
 * receipt it came from. It never changes an amount.
 */

export type TradersLedgerKind =
  /** An export invoice: its product debit. */
  | 'invoice'
  /** An export invoice's transportation cost: its own debit. */
  | 'transport'
  /** Paid with an export invoice. */
  | 'paid_now'
  /** A money receipt's payment. */
  | 'receipt'
  /** A money receipt's transport charge. */
  | 'receipt_transport'
  /** Any other payment (Cash In). */
  | 'payment'
  /** The opening balance: due or advance. */
  | 'opening'
  /** Anything else: other charges, refunds, reversals. */
  | 'adjustment'

/** Every kind, in the order the type filter lists them. */
export const TRADERS_LEDGER_KINDS: Array<{ kind: TradersLedgerKind; label: string; filterLabel: string }> = [
  { kind: 'invoice', label: 'Export invoice', filterLabel: 'Export invoices' },
  { kind: 'transport', label: 'Transportation cost', filterLabel: 'Transportation cost' },
  { kind: 'paid_now', label: 'Paid now', filterLabel: 'Paid now' },
  { kind: 'receipt', label: 'Money receipt', filterLabel: 'Money receipts' },
  { kind: 'receipt_transport', label: 'Receipt transport', filterLabel: 'Receipt transport charges' },
  { kind: 'payment', label: 'Payment', filterLabel: 'Other payments' },
  { kind: 'opening', label: 'Opening balance', filterLabel: 'Opening balance' },
  { kind: 'adjustment', label: 'Adjustment', filterLabel: 'Other adjustments' },
]

const KIND_LABEL = Object.fromEntries(TRADERS_LEDGER_KINDS.map((k) => [k.kind, k.label])) as Record<TradersLedgerKind, string>

/** An adjustment is named by its own type. */
const ADJUSTMENT_LABEL: Partial<Record<CustomerTxnType, string>> = {
  other: 'Other charge',
  refund: 'Refund',
  sale_reversal: 'Invoice reversal',
  advance: 'Advance',
  advance_adjustment: 'Advance adjustment',
}

const RECEIPT_STATUS: Record<TraderMoneyReceipt['status'], string> = {
  pending: 'Pending deposit, not yet in Cash/Bank',
  posted: 'Posted',
  cancelled: 'Cancelled',
  bounced: 'Cheque bounced',
}

export interface TradersLedgerRow {
  id: ID
  date: string
  type: CustomerTxnType
  kind: TradersLedgerKind
  /** "Export invoice", "Transportation cost" and so on; an adjustment is named by its type. */
  typeLabel: string
  /** The document the entry belongs to: the invoice or receipt number, otherwise the ledger reference. */
  documentNo: string
  /** The ledger's own reference (PAY-…, OTH-…), when it differs from the document number. */
  ledgerReference?: string
  /**
   * As the backend wrote it; a money receipt's payment is titled by its
   * receipt instead, because its details already carry the method, cheque and
   * transport that the backend's text repeats.
   */
  description: string
  /** Invoice lines, payment method, receipt status: one line each. */
  details: string[]
  debit: number
  credit: number
  /** The running balance after this entry, over the customer's whole ledger: positive = due, negative = advance. */
  balance: number
}

export interface TradersLedgerSources {
  /** Every live customer-ledger row; only `customerId`'s are used. */
  transactions: CustomerTransaction[]
  exports: TraderExport[]
  moneyReceipts: TraderMoneyReceipt[]
  accounts: Account[]
  products: Product[]
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function byId(a: ID, b: ID): number {
  const x = Number(a)
  const y = Number(b)
  return Number.isFinite(x) && Number.isFinite(y) ? x - y : byText(String(a), String(b))
}

/** The backend's order: date, then the time the row was recorded, then id. */
export function compareLedgerOrder(a: CustomerTransaction, b: CustomerTransaction): number {
  return byText(a.date, b.date) || byText(String(a.createdAt ?? ''), String(b.createdAt ?? '')) || byId(a.id, b.id)
}

const hasPaisa = (n: number) => Math.round(Math.abs(n) * 100) % 100 !== 0

/** Whole Taka like every Traders screen, with the paisa when a figure has any (a rate of ৳3.50 is never shown as ৳4). */
export const asTyped = (n: number) => (hasPaisa(n) ? formatCurrencyExact(n) : formatCurrency(n))

/**
 * One money format for a whole statement, so its columns line up: whole Taka,
 * or two decimals when any entry has paisa. Pass the customer's whole ledger,
 * not a filtered view, so the format does not change with the filters.
 */
export function ledgerMoneyFormat(rows: Array<Pick<TradersLedgerRow, 'debit' | 'credit'>>): { exact: boolean; money: (n: number) => string } {
  const exact = rows.some((r) => hasPaisa(r.debit) || hasPaisa(r.credit))
  return { exact, money: exact ? formatCurrencyExact : formatCurrency }
}

/** "৳ 13 Due", "৳ 7 Advance" or "৳ 0": the signed balance read as Due or Advance, never with a minus sign. */
export function balanceLabel(balance: number, money: (n: number) => string = formatCurrency): string {
  const status = balanceStatusOf(balance)
  return status === 'due' ? `${money(balance)} Due` : status === 'advance' ? `${money(-balance)} Advance` : money(0)
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')

const joined = (parts: Array<string | null | undefined | false>, separator = ' · ') => parts.filter(Boolean).join(separator)

/** One customer's ledger, oldest first, each row with its running balance and details. */
export function buildTradersLedger(customerId: ID, sources: TradersLedgerSources): TradersLedgerRow[] {
  const exportsById = new Map(sources.exports.map((e) => [String(e.id), e]))
  const productName = new Map(sources.products.map((p) => [p.id, p.name]))
  const accountName = new Map(sources.accounts.map((a) => [a.id, a.name]))
  const receiptByPayment = new Map<ID, TraderMoneyReceipt>()
  const receiptByCharge = new Map<ID, TraderMoneyReceipt>()
  for (const r of sources.moneyReceipts) {
    if (r.customerTransactionId) receiptByPayment.set(String(r.customerTransactionId), r)
    if (r.transportChargeTransactionId) receiptByCharge.set(String(r.transportChargeTransactionId), r)
  }

  const account = (id?: ID | null) => (id ? accountName.get(id) : undefined)
  let running = 0

  return sources.transactions
    .filter((t) => t.customerId === customerId)
    .sort(compareLedgerOrder)
    .map((t): TradersLedgerRow => {
      running += (t.debit ?? 0) - (t.credit ?? 0)
      const base = { id: t.id, date: t.date, type: t.type, description: t.description, debit: t.debit ?? 0, credit: t.credit ?? 0, balance: running }
      const exp = t.traderExportId ? exportsById.get(String(t.traderExportId)) : undefined
      const row = (kind: TradersLedgerKind, documentNo: string, details: string[], typeLabel = KIND_LABEL[kind]): TradersLedgerRow => ({
        ...base,
        kind,
        typeLabel,
        documentNo,
        ...(documentNo !== t.reference && t.reference ? { ledgerReference: t.reference } : {}),
        details: details.filter(Boolean),
      })

      if (t.type === 'sale') {
        const lines = (exp?.items ?? []).map(
          (i) => `${productName.get(i.productId) ?? 'Product'}: ${qty(billedQuantity(i))} ${UNIT_LABEL[i.unit]} × ${asTyped(i.rate)}/${UNIT_LABEL[i.unit]} = ${asTyped(i.lineTotal)}`,
        )
        return row('invoice', exp?.invoiceNo ?? t.reference, [...lines, joined([exp?.nvNo && `NV ${exp.nvNo}`, exp?.truckNo && `Truck ${exp.truckNo}`])])
      }

      if (t.type === 'other' && t.traderExportId) {
        return row('transport', exp?.invoiceNo ?? t.reference, ['Charged separately, not part of the product total'])
      }

      if (t.type === 'other' && receiptByCharge.has(t.id)) {
        const r = receiptByCharge.get(t.id)!
        return row('receipt_transport', r.receiptNo, ['Covered by the same receipt’s payment (receipt amount + transport)'])
      }

      if (t.type === 'payment' && receiptByPayment.has(t.id)) {
        const r = receiptByPayment.get(t.id)!
        const cheque = r.method === 'cheque'
        const details = [
          joined([cheque ? 'Cheque' : 'Cash', cheque && r.bankName, cheque && r.chequeNo && `Cheque no. ${r.chequeNo}`, cheque && r.chequeDate && `Dated ${formatDate(r.chequeDate)}`]),
          r.status === 'posted'
            ? joined([`Posted to ${account(r.postedAccountId) ?? 'Cash/Bank'}`, r.postedDate && `on ${formatDate(r.postedDate)}`], ' ')
            : RECEIPT_STATUS[r.status],
          // The payment credits the grand total; the transport is its own charge above it.
          r.transportCost && r.transportCost > 0 ? `Receipt ${asTyped(r.amount)} + transport ${asTyped(r.transportCost)}` : '',
          r.description ?? '',
        ]
        return { ...row('receipt', r.receiptNo, details), description: `Money receipt ${r.receiptNo}` }
      }

      if (t.type === 'payment') {
        const into = account(t.linkedAccountId)
        const details = [joined([t.method && capitalise(t.method), into && `Received into ${into}`])]
        return t.traderExportId ? row('paid_now', exp?.invoiceNo ?? t.reference, details) : row('payment', t.reference, details)
      }

      if (t.type === 'opening_balance') return row('opening', t.reference, ['Balance from before this system'])

      return row('adjustment', t.reference, [], ADJUSTMENT_LABEL[t.type] ?? capitalise(t.type))
    })
}

/** The rows a filter shows; balances stay those of the whole ledger. */
export function filterTradersLedger(rows: TradersLedgerRow[], filters: { kind?: TradersLedgerKind; from?: string; to?: string }): TradersLedgerRow[] {
  return rows.filter((r) => (!filters.kind || r.kind === filters.kind) && inRange(r.date, filters.from, filters.to))
}

export interface TradersLedgerSummary {
  /** The balance before `from`; 0 without one. Positive = due, negative = advance. */
  broughtForward: number
  /** Opening-balance entries in the period: positive = due, negative = advance. */
  opening: number
  /** Product sales: sale debits − sale-reversal credits. Transportation is never a sale. */
  sales: number
  invoiceCount: number
  /** Export transportation charged in the period. */
  transport: number
  transportCount: number
  /** Every other debit: money receipt transport charges, other charges, refunds. */
  otherCharges: number
  /** The part of `otherCharges` that is money receipt transport. */
  receiptTransport: number
  /** Payment credits: paid now + money receipts + other payments. */
  payments: number
  paidNow: number
  receipts: number
  otherPayments: number
  /** Credits that are not payments, opening advances or reversals. None are written today; kept so the summary always adds up. */
  otherCredits: number
  /** The running balance at the end of the period: positive = due, negative = advance. */
  closing: number
  totalDue: number
  availableAdvance: number
}

/**
 * The account summary for a period (the whole ledger without dates). Scoped
 * by date only, never by the type filter: these figures describe the account
 * and must add up: brought forward + opening + sales + transportation +
 * other charges − payments − other credits = closing.
 */
export function summarizeTradersLedger(rows: TradersLedgerRow[], from?: string, to?: string): TradersLedgerSummary {
  const s: TradersLedgerSummary = {
    broughtForward: 0, opening: 0, sales: 0, invoiceCount: 0, transport: 0, transportCount: 0, otherCharges: 0, receiptTransport: 0,
    payments: 0, paidNow: 0, receipts: 0, otherPayments: 0, otherCredits: 0, closing: 0, totalDue: 0, availableAdvance: 0,
  }
  let closing: number | null = null

  for (const r of rows) {
    if (from && r.date < from) {
      s.broughtForward = r.balance
      continue
    }
    // Oldest first, so nothing after this falls in the period.
    if (to && r.date > to) break
    closing = r.balance

    // The backend's own formulas: total sales = sale debits − sale-reversal
    // credits, total payments = payment credits. Every other amount goes to
    // exactly one other bucket, so the summary always adds up to the balance.
    if (r.type === 'sale') {
      s.sales += r.debit
      s.otherCredits += r.credit
      s.invoiceCount += 1
    } else if (r.type === 'sale_reversal') {
      s.sales -= r.credit
      s.otherCharges += r.debit
    } else if (r.type === 'payment') {
      s.payments += r.credit
      s.otherCharges += r.debit
      if (r.kind === 'paid_now') s.paidNow += r.credit
      else if (r.kind === 'receipt') s.receipts += r.credit
      else s.otherPayments += r.credit
    } else if (r.kind === 'transport') {
      s.transport += r.debit
      s.otherCredits += r.credit
      s.transportCount += 1
    } else if (r.type === 'opening_balance') {
      s.opening += r.debit - r.credit
    } else {
      s.otherCharges += r.debit
      s.otherCredits += r.credit
      if (r.kind === 'receipt_transport') s.receiptTransport += r.debit
    }
  }

  s.closing = closing ?? s.broughtForward
  s.totalDue = Math.max(0, s.closing)
  s.availableAdvance = Math.max(0, -s.closing)
  return s
}

/**
 * The summary as the sum that gives the closing balance, for the "balance
 * check" line: each term signed, zero terms left out except sales,
 * transportation and payments.
 */
export function balanceCheckTerms(s: TradersLedgerSummary, from?: string): Array<{ label: string; amount: number; sign: 1 | -1 }> {
  const signed = (label: string, value: number) => ({ label, amount: Math.abs(value), sign: (value < 0 ? -1 : 1) as 1 | -1 })
  return [
    ...(from && Math.abs(s.broughtForward) >= 0.005 ? [signed(s.broughtForward < 0 ? `Advance brought forward (before ${formatDate(from)})` : `Due brought forward (before ${formatDate(from)})`, s.broughtForward)] : []),
    ...(Math.abs(s.opening) >= 0.005 ? [signed(s.opening < 0 ? 'Opening advance' : 'Opening balance', s.opening)] : []),
    signed('Sales', s.sales),
    { label: 'Transportation', amount: s.transport, sign: 1 as const },
    ...(s.otherCharges >= 0.005 ? [{ label: 'Other charges', amount: s.otherCharges, sign: 1 as const }] : []),
    { label: 'Payments', amount: s.payments, sign: -1 as const },
    ...(s.otherCredits >= 0.005 ? [{ label: 'Other credits', amount: s.otherCredits, sign: -1 as const }] : []),
  ]
}

const STATEMENT_COLUMNS: PrintPayload['columns'] = [
  { key: 'date', label: 'Date' },
  { key: 'reference', label: 'Reference' },
  { key: 'type', label: 'Type' },
  { key: 'details', label: 'Details' },
  { key: 'debit', label: 'Debit', align: 'right' },
  { key: 'credit', label: 'Credit', align: 'right' },
  { key: 'balance', label: 'Balance', align: 'right' },
]

/**
 * The printed (PDF) and CSV statement, built from exactly what the screen
 * shows: the filtered rows with their whole-ledger balances, a brought-forward
 * line when the period has a start, and the period's summary.
 */
export function tradersLedgerStatement(o: {
  customer: Customer
  rows: TradersLedgerRow[]
  summary: TradersLedgerSummary
  from?: string
  to?: string
  /** The type filter's label, when one is applied. */
  kindLabel?: string
  money: (n: number) => string
  exact: boolean
  brand: PrintPayload['brand']
  footnote?: string
}): PrintPayload {
  const { summary: s, money } = o
  const period = o.from || o.to ? `${o.from ? formatDate(o.from) : 'Start'} – ${o.to ? formatDate(o.to) : 'Today'}` : 'All dates'
  const closing = balanceSummary(s.closing, { paisa: o.exact })
  return {
    title: 'Customer Ledger',
    subtitle: joined([period, o.kindLabel]),
    brand: o.brand,
    party: customerPartyPrint(o.customer),
    meta: [
      ...(o.from ? [{ label: `Brought forward (before ${formatDate(o.from)})`, value: balanceLabel(s.broughtForward, money) }] : []),
      ...(Math.abs(s.opening) >= 0.005 ? [{ label: 'Opening balance', value: balanceLabel(s.opening, money) }] : []),
      { label: 'Total sales (products)', value: money(s.sales) },
      { label: 'Transportation cost', value: money(s.transport) },
      ...(s.otherCharges >= 0.005 ? [{ label: 'Other charges', value: money(s.otherCharges) }] : []),
      { label: 'Total payments', value: money(s.payments) },
      { label: o.to ? `Balance on ${formatDate(o.to)}` : 'Current balance', value: balanceLabel(s.closing, money) },
    ],
    columns: STATEMENT_COLUMNS,
    rows: [
      ...(o.from
        ? [{ date: formatDate(o.from), reference: '', type: '', details: `Balance brought forward (before ${formatDate(o.from)})`, debit: '', credit: '', balance: balanceLabel(s.broughtForward, money) }]
        : []),
      ...o.rows.map((r) => ({
        date: formatDate(r.date),
        reference: r.ledgerReference ? `${r.documentNo} (${r.ledgerReference})` : r.documentNo,
        type: r.typeLabel,
        details: joined([r.description, ...r.details], ' · '),
        debit: r.debit ? money(r.debit) : '',
        credit: r.credit ? money(r.credit) : '',
        balance: balanceLabel(r.balance, money),
      })),
    ],
    totals: {
      date: 'Total',
      debit: money(o.rows.reduce((sum, r) => sum + r.debit, 0)),
      credit: money(o.rows.reduce((sum, r) => sum + r.credit, 0)),
      // A type filter shows some of the entries, so their total is not the balance.
      balance: o.kindLabel ? '' : balanceLabel(s.closing, money),
    },
    balance: { label: closing.label, amount: money(closing.amount), words: closing.words },
    footnote: joined(
      [
        'Transportation cost is charged as its own entry and is not included in sales.',
        'Cancelled invoices and money receipts are not shown; they remain in the Audit History.',
        o.footnote,
      ],
      ' ',
    ),
  }
}
