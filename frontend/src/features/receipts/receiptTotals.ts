import type { TraderMoneyReceipt } from '@/types'

/**
 * A Money Receipt's figures. A receipt (Traders or Industry) may carry a
 * transport cost the customer pays on top of the receipt amount; one saved
 * without it has none, so its Grand Total is the amount.
 * Same rule as TraderMoneyReceipt::grandTotal() on the backend.
 */

/** Transport cost, 0 when none. */
export function receiptTransport(r: Pick<TraderMoneyReceipt, 'transportCost'>): number {
  const t = Number(r.transportCost ?? 0)
  return Number.isFinite(t) && t > 0 ? t : 0
}

/** Grand Total = Receipt Amount + Transport Cost — what was handed over, and what posting deposits. */
export function receiptGrandTotal(r: Pick<TraderMoneyReceipt, 'amount' | 'transportCost'>): number {
  return Math.round((Number(r.amount || 0) + receiptTransport(r)) * 100) / 100
}

/**
 * The transport cost typed in the form, as the API wants it: null when blank
 * or zero (no charge), the number otherwise; NaN when it isn't a valid
 * non-negative number.
 */
export function parseTransportInput(raw: string): number | null {
  const text = raw.trim()
  if (text === '') return null
  const n = Number(text)
  if (!Number.isFinite(n) || n < 0) return Number.NaN
  return n === 0 ? null : Math.round(n * 100) / 100
}
