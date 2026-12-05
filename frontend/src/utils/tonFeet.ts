import type { TraderQuantity, TraderUnit } from '@/types'

/**
 * TON ↔ Feet for Bhuiyan Traders — always an approximation (default
 * 1 TON ≈ 25 Feet, set in Traders Settings).
 *
 * The form keeps three things: the billed unit, its quantity (what the user
 * entered, never altered), and the other unit's quantity together with
 * whether it is an *estimate*. While it is an estimate it follows the billed
 * quantity; the moment the user types an actual figure it stops following and
 * is never overwritten — until the user explicitly asks for the estimate back.
 */
export interface TonFeetState {
  unit: TraderUnit
  /** Billed quantity, as typed. */
  quantity: string
  /** The other unit, as shown/typed. */
  other: string
  otherIsEstimate: boolean
}

const otherUnit = (unit: TraderUnit): TraderUnit => (unit === 'ton' ? 'feet' : 'ton')

/** The estimate of the other unit for a billed quantity, rounded to 3 decimals. */
export function estimateOther(unit: TraderUnit, quantity: number, feetPerTon: number): number {
  if (!(quantity > 0) || !(feetPerTon > 0)) return 0
  const value = unit === 'ton' ? quantity * feetPerTon : quantity / feetPerTon
  return Math.round(value * 1000) / 1000
}

function format(value: number): string {
  return value > 0 ? String(value) : ''
}

export function initialTonFeet(unit: TraderUnit): TonFeetState {
  return { unit, quantity: '', other: '', otherIsEstimate: true }
}

/** Billed quantity typed: an estimate follows it; an actual measurement is left alone. */
export function setQuantity(state: TonFeetState, quantity: string, feetPerTon: number): TonFeetState {
  return {
    ...state,
    quantity,
    other: state.otherIsEstimate ? format(estimateOther(state.unit, Number(quantity), feetPerTon)) : state.other,
  }
}

/** Other unit typed: it is now an actual measurement (empty = back to the estimate). */
export function setOther(state: TonFeetState, other: string, feetPerTon: number): TonFeetState {
  if (other.trim() === '') return restoreEstimate({ ...state, other: '' }, feetPerTon)
  return { ...state, other, otherIsEstimate: false }
}

/** Explicitly discard the actual measurement and show the estimate again. */
export function restoreEstimate(state: TonFeetState, feetPerTon: number): TonFeetState {
  return { ...state, otherIsEstimate: true, other: format(estimateOther(state.unit, Number(state.quantity), feetPerTon)) }
}

/**
 * Switching the billed unit: the figures stay attached to their own units.
 * The old other-unit figure becomes the new billed quantity, and the old
 * billed quantity becomes the other unit — kept as an actual measurement,
 * since it is one the user typed.
 */
export function setUnit(state: TonFeetState, unit: TraderUnit, feetPerTon: number): TonFeetState {
  if (unit === state.unit) return state
  if (state.quantity === '' && state.other === '') return { ...state, unit }
  if (state.otherIsEstimate) {
    // The other figure was only an estimate: carry the typed quantity across
    // as the actual of its own unit and estimate the new billed unit from it.
    return { unit, quantity: format(estimateOther(state.unit, Number(state.quantity), feetPerTon)), other: state.quantity, otherIsEstimate: false }
  }
  return { unit, quantity: state.other, other: state.quantity, otherIsEstimate: false }
}

/** What the API takes for a line/import. */
export function toPayload(state: TonFeetState): { unit: TraderUnit; ton: number | null; feet: number | null; other_is_estimate: boolean } {
  const quantity = Number(state.quantity) || null
  const other = state.otherIsEstimate ? null : Number(state.other) || null
  return state.unit === 'ton'
    ? { unit: 'ton', ton: quantity, feet: other, other_is_estimate: state.otherIsEstimate }
    : { unit: 'feet', ton: other, feet: quantity, other_is_estimate: state.otherIsEstimate }
}

/** Back from a stored record (for editing). */
export function fromRecord(record: TraderQuantity): TonFeetState {
  const billed = record.unit === 'ton' ? record.ton : record.feet
  const other = record.unit === 'ton' ? record.feet : record.ton
  const otherIsEstimate = record.unit === 'ton' ? record.feetEstimated : record.tonEstimated
  return { unit: record.unit, quantity: billed ? String(billed) : '', other: other ? String(other) : '', otherIsEstimate }
}

export function billedQuantity(record: Pick<TraderQuantity, 'unit' | 'ton' | 'feet'>): number {
  return (record.unit === 'ton' ? record.ton : record.feet) ?? 0
}

/**
 * Report totals that never mix units or estimates: quantity billed per unit
 * (actual), plus the estimated equivalent in the other unit, kept separate.
 */
export function quantityTotals(records: Array<Pick<TraderQuantity, 'unit' | 'ton' | 'feet'>>) {
  return records.reduce(
    (sum, r) => {
      if (r.unit === 'ton') sum.billedTon += r.ton ?? 0
      else sum.billedFeet += r.feet ?? 0
      return sum
    },
    { billedTon: 0, billedFeet: 0 },
  )
}

export const UNIT_LABEL: Record<TraderUnit, string> = { ton: 'TON', feet: 'Feet' }
export { otherUnit }
