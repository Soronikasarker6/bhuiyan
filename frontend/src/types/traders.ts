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
  date: ISODate
  boatName: string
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
  total: number
  paidAmount: number
  paidAccountId: ID | null
  notes?: string | null
  items: TraderExportItem[]
  createdAt: string
  updatedAt?: string
}
