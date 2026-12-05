import { useEffect, useState } from 'react'
import { Save, Ship, X } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { DatePicker } from '@/components/ui/date-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Account, TraderImport, TraderUnit } from '@/types'
import type { ImportInput } from '@/services/api/tradersService'
import { formatCurrency, todayISO } from '@/utils/format'
import { fromRecord, initialTonFeet, toPayload, UNIT_LABEL, type TonFeetState } from '@/utils/tonFeet'
import { TonFeetFields } from './TonFeetFields'

const NO_ACCOUNT = '__none__'

/**
 * Record or correct an import (a boat load).
 *
 * Billed in one unit; Total = quantity × that unit's price (the other unit's
 * price can be noted but is not used). "Paid now" posts a Cash Out from the
 * chosen Traders account; any remainder is shown as unpaid.
 */
export function ImportForm({
  editing,
  accounts,
  feetPerTon,
  defaultUnit,
  onSubmit,
  onCancelEdit,
}: {
  editing: TraderImport | null
  accounts: Account[]
  feetPerTon: number
  defaultUnit: TraderUnit
  onSubmit: (input: ImportInput) => Promise<boolean>
  onCancelEdit: () => void
}) {
  const [date, setDate] = useState(todayISO())
  const [boat, setBoat] = useState('')
  const [qty, setQty] = useState<TonFeetState>(initialTonFeet(defaultUnit))
  const [priceTon, setPriceTon] = useState('')
  const [priceFeet, setPriceFeet] = useState('')
  const [paid, setPaid] = useState('')
  const [accountId, setAccountId] = useState(NO_ACCOUNT)
  const [notes, setNotes] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const reset = () => {
    setDate(todayISO())
    setBoat('')
    setQty(initialTonFeet(defaultUnit))
    setPriceTon('')
    setPriceFeet('')
    setPaid('')
    setAccountId(NO_ACCOUNT)
    setNotes('')
    setReason('')
    setErrors({})
  }

  // Load the record being corrected — its own stored quantities and flags,
  // so an actual measurement stays an actual measurement.
  useEffect(() => {
    if (!editing) {
      reset()
      return
    }
    setDate(editing.date)
    setBoat(editing.boatName)
    setQty(fromRecord(editing))
    setPriceTon(editing.pricePerTon != null ? String(editing.pricePerTon) : '')
    setPriceFeet(editing.pricePerFeet != null ? String(editing.pricePerFeet) : '')
    setPaid(editing.paidAmount ? String(editing.paidAmount) : '')
    setAccountId(editing.paidAccountId ?? NO_ACCOUNT)
    setNotes(editing.notes ?? '')
    setReason('')
    setErrors({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  const price = Number(qty.unit === 'ton' ? priceTon : priceFeet) || 0
  const total = Math.round((Number(qty.quantity) || 0) * price * 100) / 100
  const paidNumber = Number(paid) || 0

  const validate = () => {
    const next: Record<string, string> = {}
    if (!boat.trim()) next.boat = 'Enter the boat name'
    if (!(Number(qty.quantity) > 0)) next.qty = `Enter the quantity in ${UNIT_LABEL[qty.unit]}`
    if (!(price >= 0) || (qty.unit === 'ton' ? priceTon : priceFeet) === '') next.price = `Enter the price per ${UNIT_LABEL[qty.unit]}`
    if (paidNumber < 0) next.paid = 'Paid amount cannot be negative'
    if (paidNumber > total) next.paid = 'Paid now cannot be more than the total'
    if (paidNumber > 0 && accountId === NO_ACCOUNT) next.account = 'Choose the account it was paid from'
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!validate()) return
    setBusy(true)
    const ok = await onSubmit({
      date,
      boat_name: boat.trim(),
      ...toPayload(qty),
      price_per_ton: priceTon === '' ? null : Number(priceTon),
      price_per_feet: priceFeet === '' ? null : Number(priceFeet),
      paid_amount: paidNumber,
      paid_account_id: paidNumber > 0 ? accountId : null,
      notes: notes.trim() || undefined,
      reason: editing ? reason.trim() || undefined : undefined,
    })
    setBusy(false)
    if (ok && !editing) reset()
  }

  return (
    <Section
      title={editing ? `Correct import · ${editing.boatName}` : 'New import'}
      description="One unit is billed per import — the total uses that unit's price only."
      icon={Ship}
      actions={
        editing ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCancelEdit}>
            <X />
            Cancel edit
          </Button>
        ) : undefined
      }
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Date" htmlFor="imp-date">
            <DatePicker id="imp-date" value={date} max={todayISO()} onChange={setDate} />
          </Field>
          <Field label="Boat name" htmlFor="imp-boat" error={errors.boat}>
            <Input id="imp-boat" value={boat} placeholder="MV Sonar Tori" onChange={(e) => setBoat(e.target.value)} aria-invalid={Boolean(errors.boat)} />
          </Field>
        </div>

        <TonFeetFields idPrefix="imp" value={qty} onChange={setQty} feetPerTon={feetPerTon} error={errors.qty} />

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={`Price per TON${qty.unit === 'ton' ? ' (used)' : ''}`} htmlFor="imp-price-ton" error={qty.unit === 'ton' ? errors.price : undefined}>
            <Input id="imp-price-ton" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={priceTon} onChange={(e) => setPriceTon(e.target.value)} />
          </Field>
          <Field label={`Price per Feet${qty.unit === 'feet' ? ' (used)' : ''}`} htmlFor="imp-price-feet" error={qty.unit === 'feet' ? errors.price : undefined}>
            <Input id="imp-price-feet" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={priceFeet} onChange={(e) => setPriceFeet(e.target.value)} />
          </Field>
          <Field label="Total" hint={`${UNIT_LABEL[qty.unit]} quantity × price per ${UNIT_LABEL[qty.unit]}`}>
            <p className="flex h-[1.625rem] items-center rounded-md border border-border bg-secondary/50 px-2.5 font-mono text-[0.8125rem] font-semibold">
              {formatCurrency(total)}
            </p>
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Paid now (optional)" htmlFor="imp-paid" error={errors.paid} hint={paidNumber > 0 && paidNumber < total ? `Unpaid: ${formatCurrency(total - paidNumber)}` : undefined}>
            <Input id="imp-paid" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={paid} onChange={(e) => setPaid(e.target.value)} />
          </Field>
          <Field label="Paid from account" htmlFor="imp-account" error={errors.account}>
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger id="imp-account">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_ACCOUNT}>Not paid now</SelectItem>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <Field label="Notes (optional)" htmlFor="imp-notes">
          <Textarea id="imp-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Supplier, landing ghat, anything worth noting" />
        </Field>
        {editing && (
          <Field label="Reason for the correction (optional)" htmlFor="imp-reason" hint="Kept in the audit history.">
            <Input id="imp-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}

        <Button type="submit" className="w-full" loading={busy}>
          <Save />
          {editing ? 'Save correction' : `Record import — ${formatCurrency(total)}`}
        </Button>
      </form>
    </Section>
  )
}
