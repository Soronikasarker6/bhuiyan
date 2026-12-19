import { useEffect, useRef, useState } from 'react'
import { Save } from 'lucide-react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { DatePicker } from '@/components/ui/date-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Account, Product, TraderImport, TraderRawMaterial, TraderUnit } from '@/types'
import type { ImportInput } from '@/services/api/tradersService'
import { formatCurrency, todayISO } from '@/utils/format'
import { fromRecord, initialTonFeet, toPayload, UNIT_LABEL, type TonFeetState } from '@/utils/tonFeet'
import { cn } from '@/utils/cn'
import { TonFeetFields } from './TonFeetFields'
import styles from './traders.module.css'

const NO_ACCOUNT = '__none__'

/**
 * Record or correct an import (a boat load).
 *
 * Billed in one unit; Total = quantity × that unit's price (the other unit's
 * price can be noted but is not used). "Paid now" posts a Cash Out from the
 * chosen Traders account; any remainder is shown as unpaid.
 *
 * An import brings in raw material and adds to Raw Material Stock — never to
 * a finished product. A legacy import (recorded before raw stock existed)
 * shows its product read-only as "Legacy — Pending Classification": it is
 * kept as it is, and reclassifying it needs separate approval.
 */
export const LEGACY_LABEL = 'Legacy — Pending Classification'
export function ImportForm({
  open,
  editing,
  accounts,
  products,
  rawMaterials,
  feetPerTon,
  defaultUnit,
  onSubmit,
  onCancelEdit,
}: {
  /** Shown as a modal; `onCancelEdit` closes it (new or correction alike). */
  open: boolean
  editing: TraderImport | null
  accounts: Account[]
  /** Only to name a legacy import's product. */
  products: Product[]
  rawMaterials: TraderRawMaterial[]
  feetPerTon: number
  defaultUnit: TraderUnit
  onSubmit: (input: ImportInput) => Promise<boolean>
  onCancelEdit: () => void
}) {
  const [date, setDate] = useState(todayISO())
  const [boat, setBoat] = useState('')
  const firstRaw = () => (rawMaterials.filter((r) => r.active).length === 1 ? rawMaterials.find((r) => r.active)!.id : '')
  const [rawMaterialId, setRawMaterialId] = useState(firstRaw)
  const [nvNo, setNvNo] = useState('')
  const [truckNo, setTruckNo] = useState('')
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
    setRawMaterialId(firstRaw())
    setNvNo('')
    setTruckNo('')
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
    setRawMaterialId(editing.rawMaterialId ?? '')
    // Loaded from the record, so saving an edit never clears them by accident.
    setNvNo(editing.nvNo ?? '')
    setTruckNo(editing.truckNo ?? '')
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

  const legacy = Boolean(editing && !editing.rawMaterialId)
  const legacyProduct = editing?.productId ? products.find((p) => p.id === editing.productId)?.name ?? 'Unknown product' : null
  const rawOptions = rawMaterials.filter((r) => r.active || r.id === rawMaterialId)
  const price = Number(qty.unit === 'ton' ? priceTon : priceFeet) || 0
  const total = Math.round((Number(qty.quantity) || 0) * price * 100) / 100
  const paidNumber = Number(paid) || 0

  const validate = () => {
    const next: Record<string, string> = {}
    if (!boat.trim()) next.boat = 'Enter the boat name'
    if (!legacy && !rawMaterialId) next.rawMaterial = 'Choose the raw material'
    if (!(Number(qty.quantity) > 0)) next.qty = `Enter the quantity in ${UNIT_LABEL[qty.unit]}`
    if (!(price >= 0) || (qty.unit === 'ton' ? priceTon : priceFeet) === '') next.price = `Enter the price per ${UNIT_LABEL[qty.unit]}`
    if (paidNumber < 0) next.paid = 'Paid amount cannot be negative'
    if (paidNumber > total) next.paid = 'Paid now cannot be more than the total'
    if (paidNumber > 0 && accountId === NO_ACCOUNT) next.account = 'Choose the account it was paid from'
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const submit = async (event?: { preventDefault: () => void }) => {
    event?.preventDefault()
    if (!validate()) return
    setBusy(true)
    const ok = await onSubmit({
      date,
      boat_name: boat.trim(),
      // A legacy import keeps its product (or none): nothing is sent for it.
      ...(legacy ? {} : { raw_material_id: rawMaterialId }),
      nv_no: nvNo.trim() || null,
      truck_no: truckNo.trim() || null,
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

  const [confirmDiscard, setConfirmDiscard] = useState(false)
  // A new import with anything typed, or a correction with a reason typed, is worth a prompt before it is thrown away.
  const dirty = editing
    ? reason.trim() !== ''
    : Boolean(boat.trim() || nvNo.trim() || truckNo.trim() || qty.quantity || priceTon || priceFeet || paid || notes.trim())

  const requestClose = () => {
    if (busy) return
    if (dirty) setConfirmDiscard(true)
    else onCancelEdit()
  }
  const discard = () => {
    if (!editing) reset()
    setConfirmDiscard(false)
    onCancelEdit()
  }

  const L = 'h-10 text-base'
  const usedUnit = qty.unit
  const otherUnitKey = usedUnit === 'ton' ? 'feet' : 'ton'
  const priceInput = (unit: 'ton' | 'feet', large: boolean) => (
    <Input
      id={`imp-price-${unit}`}
      type="number"
      inputMode="decimal"
      min={0}
      step="any"
      placeholder="0"
      className={large ? `${L} font-mono` : 'font-mono'}
      value={unit === 'ton' ? priceTon : priceFeet}
      onChange={(e) => (unit === 'ton' ? setPriceTon : setPriceFeet)(e.target.value)}
    />
  )

  void open
  // The form sits on the page; loading a record for editing brings it into view.
  const cardRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (editing) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [editing])

  return (
    <>
    <section ref={cardRef} className="scroll-mt-4 min-w-0 rounded-xl border border-border bg-card shadow-card">
      <header className="border-b border-border px-4 py-3">
        <h2 className="text-[0.9375rem] font-semibold leading-tight tracking-tight">{editing ? `Correct import · ${editing.boatName}` : 'New import'}</h2>
      </header>
      <div className="p-3 sm:p-4">
      <p className="mb-5 px-1 text-sm text-muted-foreground">One unit is billed per import — the total uses that unit's price only.</p>
      <form onSubmit={submit} noValidate className="space-y-5 p-1">
        <section className={styles.formSection} aria-labelledby="imp-sec-info">
          <h3 id="imp-sec-info" className={styles.formSectionTitle}>Import information</h3>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field required label="Date" htmlFor="imp-date">
              <DatePicker id="imp-date" value={date} max={todayISO()} onChange={setDate} />
            </Field>
            <Field required label="Boat name" htmlFor="imp-boat" error={errors.boat}>
              <Input id="imp-boat" className={L} value={boat} placeholder="MV Sonar Tori" onChange={(e) => setBoat(e.target.value)} aria-invalid={Boolean(errors.boat)} />
            </Field>
{legacy ? (
              <Field label="Stock item" htmlFor="imp-legacy" hint="Recorded before raw material stock. Kept as it is — reclassifying needs separate approval.">
                <Input
                  id="imp-legacy"
                  className={`${L} bg-secondary/40 text-muted-foreground`}
                  readOnly
                  tabIndex={-1}
                  value={`${LEGACY_LABEL}: ${legacyProduct ?? 'no product'}`}
                />
              </Field>
            ) : (
              <Field required label="Raw material" htmlFor="imp-raw" error={errors.rawMaterial} hint="Adds to Raw Material Stock">
                <Select value={rawMaterialId} onValueChange={setRawMaterialId}>
                  <SelectTrigger id="imp-raw" className={L}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">Choose the raw material</SelectItem>
                    {rawOptions.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="NV No. (optional)" htmlFor="imp-nv">
              <Input id="imp-nv" className={L} value={nvNo} maxLength={60} placeholder="e.g. NV-7781" onChange={(e) => setNvNo(e.target.value)} />
            </Field>
            <Field label="Truck No. (optional)" htmlFor="imp-truck">
              <Input id="imp-truck" className={L} value={truckNo} maxLength={40} placeholder="e.g. DHA-1234" onChange={(e) => setTruckNo(e.target.value)} />
            </Field>
          </div>
        </section>

        <section className={cn(styles.formSection, 'space-y-3')} aria-labelledby="imp-sec-qty">
          <h3 id="imp-sec-qty" className={cn(styles.formSectionTitle, 'mb-0')}>Quantity &amp; pricing</h3>
          <div className={styles.lineCard}>
            <TonFeetFields
              idPrefix="imp"
              value={qty}
              onChange={setQty}
              feetPerTon={feetPerTon}
              error={errors.qty}
              priceField={
                <Field required label={`Price per ${UNIT_LABEL[usedUnit]}`} htmlFor={`imp-price-${usedUnit}`} error={errors.price}>
                  {priceInput(usedUnit, true)}
                </Field>
              }
              trailing={
                <div className="sm:w-56">
                  <Field label={`Price per ${UNIT_LABEL[otherUnitKey]} (optional)`} htmlFor={`imp-price-${otherUnitKey}`} hint="Noted only — not used in the total">
                    {priceInput(otherUnitKey, false)}
                  </Field>
                </div>
              }
            />
          </div>
        </section>

        <section className={cn(styles.formSection, 'space-y-4')} aria-labelledby="imp-sec-total">
          <h3 id="imp-sec-total" className={cn(styles.formSectionTitle, 'mb-0')}>Payment &amp; total</h3>
          <div className="flex items-center justify-between rounded-lg border border-primary-700/40 bg-primary-700/5 px-4 py-3">
            <span>
              <span className="block text-sm font-medium">Total</span>
              <span className="block text-2xs text-muted-foreground">{UNIT_LABEL[usedUnit]} quantity × price per {UNIT_LABEL[usedUnit]}</span>
            </span>
            <span className="font-mono text-2xl font-bold text-primary-700">{formatCurrency(total)}</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Paid now (optional)" htmlFor="imp-paid" error={errors.paid} hint={paidNumber > 0 && paidNumber < total ? `Unpaid: ${formatCurrency(total - paidNumber)}` : undefined}>
              <Input id="imp-paid" type="number" inputMode="decimal" min={0} step="any" placeholder="0" className={`${L} font-mono`} value={paid} onChange={(e) => setPaid(e.target.value)} />
            </Field>
            <Field label="Paid from account" htmlFor="imp-account" error={errors.account}>
              <Select value={accountId} onValueChange={setAccountId}>
                <SelectTrigger id="imp-account" className={L}>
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
            <Textarea id="imp-notes" rows={3} className="text-base" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Supplier, landing ghat, anything worth noting" />
          </Field>
          {editing && (
            <Field label="Reason for the correction (optional)" htmlFor="imp-reason" hint="Kept in the audit history.">
              <Input id="imp-reason" className={L} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          )}
        </section>

        {/* Enter in a field still submits; the visible button is below. */}
        <button type="submit" hidden />
      </form>
      </div>
      <footer className="flex flex-col-reverse gap-2 border-t border-border px-3 py-3 sm:flex-row sm:justify-end sm:px-4 [&>*]:w-full sm:[&>*]:w-auto">
              {(editing || dirty) && (
<Button variant="ghost" onClick={requestClose} disabled={busy}>
                Cancel
              </Button>
)}
              <Button loading={busy} onClick={submit}>
                <Save />
                {editing ? 'Save correction' : `Record import — ${formatCurrency(total)}`}
              </Button>
      </footer>
    </section>
    <ConfirmDialog
      open={confirmDiscard}
      onOpenChange={setConfirmDiscard}
      title={editing ? 'Discard this correction?' : 'Discard this import?'}
      description="What you have typed so far will be lost. Nothing has been saved yet."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      onConfirm={discard}
    />
    </>
  )
}
