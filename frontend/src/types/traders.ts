import type { ID, ISODate } from './common'

/**
 * Bhuiyan Traders — a separate business sharing only users and sign-in.
 *
 * TON and Feet: every import and export line is billed in ONE unit; its total
 * is quantity-in-that-unit × that unit's price. The other unit is either an
 * actual measurement the user entered (`*Estimated: false`) or an estimate
 * from the Feet-per-TON factor recorded with it (`*Estimated: true`).
 * Estimates are never added to actual quantities.
 */
export type TraderUnit = 'ton' | 'feet'

export interface TradersSettings {
  /** Approximate — 1 TON ≈ this many Feet. Only used to estimate. */
  feetPerTon: number
  invoicePrefix: string
  defaultUnit: TraderUnit
  pdfFooterNote: string
}

export interface TraderQuantity {
  unit: TraderUnit
  ton: number | null
  feet: number | null
  tonEstimated: boolean
  feetEstimated: boolean
  /** The factor in effect when the record was made. */
  feetPerTon: number
}

export interface TraderImport extends TraderQuantity {
  id: ID
  /** IMP-<year>-<nnn>, given by the server. */
  referenceNo?: string | null
  date: ISODate
  boatName: string
  /** Null only on imports recorded before products were tracked. */
  productId?: ID | null
  /** Optional; null on records saved without one. */
  nvNo?: string | null
  truckNo?: string | null
  pricePerTon: number | null
  pricePerFeet: number | null
  total: number
  paidAmount: number
  paidAccountId: ID | null
  notes?: string | null
  createdAt: string
  updatedAt?: string
}

export interface TraderExportItem extends TraderQuantity {
  id: ID
  productId: ID
  /** Price per the billed unit. */
  rate: number
  lineTotal: number
}

export interface TraderExport {
  id: ID
  invoiceNo: string
  date: ISODate
  customerId: ID
  /** Optional; null on records saved without one. */
  nvNo?: string | null
  truckNo?: string | null
  /** Product lines only — transportation is never part of it. */
  total: number
  /**
   * Optional transportation cost; null when not entered. Never part of
   * `total` or Cash & Bank. While `transportCharged`, it is its own debit on
   * the customer's ledger ("Transportation Cost — <invoice>"), so the customer
   * owes `total` + `transportCost`.
   */
  transportCost?: number | null
  /** True while the transportation cost is a debit on the customer's ledger. */
  transportCharged?: boolean
  paidAmount: number
  paidAccountId: ID | null
  notes?: string | null
  items: TraderExportItem[]
  createdAt: string
  updatedAt?: string
}

export type MoneyReceiptMethod = 'cash' | 'cheque'
/** pending = recorded, not yet in any account; posted = in Cash/Bank; cancelled; bounced (cheque not honoured). */
export type MoneyReceiptStatus = 'pending' | 'posted' | 'cancelled' | 'bounced'

/**
 * Money a customer handed over. It credits the customer at once (one
 * customer payment, `customerTransactionId`) but reaches the Cash & Bank
 * Ledger only when posted. Cancelled / bounced receipts reverse that payment.
 */
export interface TraderMoneyReceipt {
  id: ID
  receiptNo: string
  date: ISODate
  customerId: ID
  description?: string | null
  /** The receipt amount — what reduces the customer's due. */
  amount: number
  /**
   * Optional (Traders and Industry): transport the customer pays on top of
   * `amount`. Charged to the customer as its own debit; the payment and the
   * posted Cash In carry the Grand Total (amount + transport). Null when none.
   */
  transportCost?: number | null
  method: MoneyReceiptMethod
  bankName?: string | null
  chequeNo?: string | null
  chequeDate?: ISODate | null
  status: MoneyReceiptStatus
  customerTransactionId?: ID | null
  /** The transport charge's ledger row, while the receipt carries one. */
  transportChargeTransactionId?: ID | null
  postedAccountId?: ID | null
  postedDate?: ISODate | null
  statusReason?: string | null
  createdAt: string
  updatedAt?: string
}

/** One unit's stock for a product — counted only from records billed in that unit, never converted. */
export interface TraderStockLine {
  imported: number
  exported: number
  available: number
}

/** Backend-calculated Bhuiyan Traders stock (TradersStockService) — shared by the Import and Export pages. */
export interface TraderStock {
  products: Array<{ productId: ID; name: string; code: string; ton: TraderStockLine; feet: TraderStockLine }>
  /** Imports recorded before products were tracked. */
  unassigned: { ton: number; feet: number; count: number }
}
