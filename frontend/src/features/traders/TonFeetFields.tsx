import type { ReactNode } from 'react'
import { Info, RotateCcw } from 'lucide-react'
import { Field } from '@/components/Field'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/misc'
import type { TraderUnit } from '@/types'
import { cn } from '@/utils/cn'
import { otherUnit, setOther, setQuantity, setUnit, restoreEstimate, UNIT_LABEL, type TonFeetState } from '@/utils/tonFeet'
import styles from './traders.module.css'

/**
 * Quantity in TON or Feet, with the other unit shown as an *estimate*.
 *
 * - The billed unit is chosen first; its quantity is what's priced and is
 *   never changed by the form.
 * - The other unit follows as an estimate (1 TON ≈ factor Feet), clearly
 *   badged "Estimated".
 * - Typing in the other unit records an actual measurement; it then stays as
 *   typed — later changes to the billed quantity never overwrite it — until
 *   "Use estimate" is pressed.
 */
export function TonFeetFields({
  idPrefix,
  value,
  onChange,
  feetPerTon,
  error,
  compact = false,
  priceField,
  trailing,
}: {
  idPrefix: string
  value: TonFeetState
  onChange: (next: TonFeetState) => void
  feetPerTon: number
  error?: string
  compact?: boolean
  /**
   * Optional: the billed unit's price field. When given, the quantity and its
   * price sit side by side (larger inputs), and the other-unit estimate moves
   * to its own row beside `trailing` (e.g. the line total). Without it the
   * layout is unchanged.
   */
  priceField?: ReactNode
  trailing?: ReactNode
}) {
  const other = otherUnit(value.unit)
  const split = priceField !== undefined
  const inputSize = split ? 'h-10 text-base font-mono' : undefined

  const toggle = (
    <>
      <Field label="Billed in" htmlFor={`${idPrefix}-unit`}>
        <div id={`${idPrefix}-unit`} role="radiogroup" aria-label="Billed unit" className={cn(styles.unitToggle, split && styles.unitToggleLarge)}>
          {(['ton', 'feet'] as TraderUnit[]).map((unit) => (
            <button
              key={unit}
              type="button"
              role="radio"
              aria-checked={value.unit === unit}
              data-active={value.unit === unit}
              className={styles.unitOption}
              onClick={() => onChange(setUnit(value, unit, feetPerTon))}
            >
              {UNIT_LABEL[unit]}
            </button>
          ))}
        </div>
      </Field>

    </>
  )
  const quantity = (
    <>
      <Field required label={`Quantity (${UNIT_LABEL[value.unit]})`} htmlFor={`${idPrefix}-qty`} error={error}>
        <Input
          id={`${idPrefix}-qty`}
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          placeholder="0"
          value={value.quantity}
          aria-invalid={Boolean(error)}
          className={inputSize}
          onChange={(e) => onChange(setQuantity(value, e.target.value, feetPerTon))}
        />
      </Field>

    </>
  )
  const otherField = (
    <>
      <Field
        label={`${UNIT_LABEL[other]} ${value.otherIsEstimate ? '(estimated)' : '(actual)'}`}
        htmlFor={`${idPrefix}-other`}
        hint={value.otherIsEstimate ? `≈ 1 TON = ${feetPerTon} Feet — type the actual measurement if it differs` : 'Actual measurement — kept as entered'}
      >
        <div className="relative">
          <Input
            id={`${idPrefix}-other`}
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            placeholder="—"
            value={value.other}
            className={cn('pr-24', inputSize, value.otherIsEstimate && styles.estimateInput)}
            onChange={(e) => onChange(setOther(value, e.target.value, feetPerTon))}
          />
          <span className="absolute right-1.5 top-1/2 -translate-y-1/2">
            {value.otherIsEstimate ? (
              <Badge variant="outline" className="gap-1 py-0 text-2xs font-normal">
                <Info className="h-3 w-3" aria-hidden />
                Estimated
              </Badge>
            ) : (
              <button
                type="button"
                className={styles.useEstimate}
                onClick={() => onChange(restoreEstimate(value, feetPerTon))}
                title="Discard the actual measurement and show the estimate again"
              >
                <RotateCcw className="h-3 w-3" aria-hidden />
                Use estimate
              </button>
            )}
          </span>
        </div>
      </Field>
    </>
  )

  if (split) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[auto_1fr_1fr]">
          <div className="sm:col-span-2 lg:col-span-1">{toggle}</div>
          {quantity}
          {priceField}
        </div>
        <div className="grid items-end gap-4 sm:grid-cols-[1fr_auto]">
          {otherField}
          {trailing}
        </div>
      </div>
    )
  }

  return (
    <div className={cn('grid gap-3', compact ? 'sm:grid-cols-[auto_1fr_1fr]' : 'sm:grid-cols-[auto_1fr_1fr]')}>
      {toggle}
      {quantity}
      {otherField}
    </div>
  )
}

/** "12.5 TON · ≈ 312.5 Feet (est.)" — the billed figure first, the other marked when estimated. */
export function QuantityText({
  unit,
  ton,
  feet,
  tonEstimated,
  feetEstimated,
}: {
  unit: TraderUnit
  ton: number | null
  feet: number | null
  tonEstimated: boolean
  feetEstimated: boolean
}) {
  const fmt = (n: number | null) => (n ?? 0).toLocaleString('en-US', { maximumFractionDigits: 3 })
  const billed = unit === 'ton' ? `${fmt(ton)} TON` : `${fmt(feet)} Feet`
  const otherValue = unit === 'ton' ? feet : ton
  const otherEstimated = unit === 'ton' ? feetEstimated : tonEstimated
  const otherLabel = unit === 'ton' ? 'Feet' : 'TON'

  return (
    <span className="whitespace-nowrap">
      <span className="font-medium">{billed}</span>
      {otherValue ? (
        <span className="ml-1.5 text-2xs text-muted-foreground">
          {otherEstimated ? '≈ ' : ''}
          {fmt(otherValue)} {otherLabel}
          {otherEstimated ? ' est.' : ' actual'}
        </span>
      ) : null}
    </span>
  )
}
