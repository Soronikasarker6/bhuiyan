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
  /**
   * The raw material this import brought in (Raw Material Stock). Null only on
   * legacy imports, recorded before raw stock existed.
   */
  rawMaterialId?: ID | null
  /**
   * Legacy imports only: the finished product it was recorded against (or
   * null). "Legacy — Pending Classification": still counted in that product's
   * stock, as before, until a separately approved reclassification.
   */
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
  /** Product lines only — transport is never part of it. */
  total: number
  /** Optional; recorded beside the sale, not added to `total`, the due or Cash & Bank. Null when not entered. */
  transportCost?: number | null
  paidAmount: number
  paidAccountId: ID | null
  notes?: string | null
  /** Set when an authorized user saved it past the available stock — with why, who, when and the shortage shown. */
  stockOverrideReason?: string | null
  stockOverrideByUserId?: ID | null
  stockOverrideAt?: string | null
  stockShortage?: StockShortage[] | null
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

/** A raw material imports bring in (e.g. Raw Limestone). */
export interface TraderRawMaterial {
  id: ID
  code: string
  name: string
  active: boolean
}

/**
 * Counted balance at the start of `asOf`. TON and Feet are independent:
 * null = not counted in that unit (never derived from the other).
 */
export interface TraderOpening {
  id: ID
  asOf: ISODate
  ton: number | null
  feet: number | null
  remarks: string | null
  /** When it was keyed in — not the count date. */
  createdAt?: string | null
  updatedAt?: string | null
}

/** What removing an opening would change, from the server — nothing is changed by asking. */
export interface OpeningRemovalPreview {
  item: string
  type: 'raw_material' | 'finished_product'
  opening: TraderOpening
  current: { ton: number; feet: number }
  afterRemoval: { ton: number; feet: number }
  /** Records dated before the count date that would count again. */
  reactivatedRecords: number
}

/**
 * Raw Material Stock in one unit. `null` on an outflow = "Not yet recorded"
 * (no workflow yet; nothing deducted). `opening` null = not counted in this unit.
 */
export interface TraderRawStockUnit {
  opening: number | null
  imported: number
  productionConsumption: number | null
  rawSales: number | null
  wastage: number | null
  current: number
}

/** Finished Goods Stock in one unit. `produced` null = "Not yet recorded". */
export interface TraderFinishedStockUnit {
  opening: number | null
  /** Imports recorded against this product before raw stock existed — counted as before. */
  legacyImported: number
  produced: number | null
  exported: number
  current: number
}

/** Per unit: records with no actual quantity in it (only estimated or none) — left out of that unit's total. */
export interface TraderIncompleteCounts {
  ton: number
  feet: number
}

export interface TraderRawStock {
  rawMaterialId: ID
  code: string
  name: string
  active: boolean
  opening: TraderOpening | null
  ton: TraderRawStockUnit
  feet: TraderRawStockUnit
  imports: number
  /** Imports dated before the count date — already in the opening. */
  beforeOpening: number
  incomplete: TraderIncompleteCounts
}

export interface TraderFinishedStock {
  productId: ID
  code: string
  name: string
  active: boolean
  opening: TraderOpening | null
  ton: TraderFinishedStockUnit
  feet: TraderFinishedStockUnit
  legacyImports: number
  exportLines: number
  beforeOpening: { legacyImports: number; exportLines: number }
  incomplete: TraderIncompleteCounts
}

/**
 * Backend-calculated Bhuiyan Traders stock (TradersStockService). Raw and
 * finished goods are separate; TON and Feet are independent and count only
 * actual quantities — never a Feet-per-TON estimate.
 */
export interface TraderStock {
  rawMaterials: TraderRawStock[]
  finished: TraderFinishedStock[]
  /** Legacy imports with no product — listed apart, in no stock. */
  unassigned: { ton: number; feet: number; count: number; references: Array<string | null> }
  /** Workflows not built yet, shown as "Not yet recorded". */
  notRecorded: { raw: string[]; finished: string[] }
}

/** One product/unit an export would take more of than is in stock. */
export interface StockShortage {
  productId: ID
  product: string
  unit: TraderUnit
  available: number
  requested: number
  deficit: number
}
