import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Save, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { DatePicker } from '@/components/ui/date-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Account, Customer, Product, TraderExport, TraderUnit } from '@/types'
import type { ExportInput } from '@/services/api/tradersService'
import { formatCurrency, todayISO } from '@/utils/format'
import { fromRecord, initialTonFeet, toPayload, UNIT_LABEL, type TonFeetState } from '@/utils/tonFeet'
import { TonFeetFields } from './TonFeetFields'
import { cn } from '@/utils/cn'
import styles from './traders.module.css'

const NO_ACCOUNT = '__none__'

interface Line {
  key: number
  productId: string
  qty: TonFeetState
  rate: string
  /** Once the user types a rate, product/unit changes stop replacing it. */
  rateTouched: boolean
}

let nextKey = 1
const newLine = (unit: TraderUnit): Line => ({ key: nextKey++, productId: '', qty: initialTonFeet(unit), rate: '', rateTouched: false })

function defaultRate(product: Product | undefined, unit: TraderUnit): string {
  const value = unit === 'ton' ? product?.defaultPricePerTon : product?.defaultPricePerFeet
  return value != null ? String(value) : ''
}

/**
 * New or corrected export invoice. Each line is billed in TON or Feet at that
 * unit's rate — the other unit is only an estimate (or an actual measurement
 * if typed) and never affects the price. The invoice adds to the customer's
 * due; "Paid now" is recorded as their payment into a Traders account.
 * Transport cost is optional: never added to a line or the product total, it
 * is charged to the customer as its own ledger entry, so the customer owes the
 * grand total (products + transport) and "Paid now" may cover it. Never a
 * Cash & Bank entry by itself.
 */
export function ExportForm({
  open,
  editing,
  invoiceNo,
  customers,
  products,
  accounts,
  feetPerTon,
  defaultUnit,
  onSubmit,
  onCancelEdit,
}: {
  /** Shown as a modal; `onCancelEdit` closes it (new or correction alike). */
  open: boolean
  editing: TraderExport | null
  invoiceNo: string
  customers: Customer[]
  products: Product[]
  accounts: Account[]
  feetPerTon: number
  defaultUnit: TraderUnit
  onSubmit: (input: ExportInput) => Promise<boolean>
  onCancelEdit: () => void
}) {
  const [date, setDate] = useState(todayISO())
  const [customerId, setCustomerId] = useState('')
  const [nvNo, setNvNo] = useState('')
  const [truckNo, setTruckNo] = useState('')
  const [lines, setLines] = useState<Line[]>([newLine(defaultUnit)])
  const [transport, setTransport] = useState('')
  const [paid, setPaid] = useState('')
  const [accountId, setAccountId] = useState(NO_ACCOUNT)
  const [notes, setNotes] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  // Inactive products stay selectable only on an invoice that already uses them.
  const productOptions = useMemo(() => {
    const used = new Set(editing?.items.map((i) => i.productId) ?? [])
    return products.filter((p) => p.active || used.has(p.id))
  }, [products, editing])

  const reset = () => {
    setDate(todayISO())
    setCustomerId('')
    setNvNo('')
    setTruckNo('')
    setLines([newLine(defaultUnit)])
    setTransport('')
    setPaid('')
    setAccountId(NO_ACCOUNT)
    setNotes('')
    setReason('')
    setErrors({})
  }

  useEffect(() => {
    if (!editing) {
      reset()
      return
    }
    setDate(editing.date)
    setCustomerId(editing.customerId)
    // Loaded from the record, so saving an edit never clears them by accident.
    setNvNo(editing.nvNo ?? '')
    setTruckNo(editing.truckNo ?? '')
    setLines(editing.items.map((i) => ({ key: nextKey++, productId: i.productId, qty: fromRecord(i), rate: String(i.rate), rateTouched: true })))
    setTransport(editing.transportCost != null ? String(editing.transportCost) : '')
    setPaid(editing.paidAmount ? String(editing.paidAmount) : '')
    setAccountId(editing.paidAccountId ?? NO_ACCOUNT)
    setNotes(editing.notes ?? '')
    setReason('')
    setErrors({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  const lineTotal = (l: Line) => Math.round((Number(l.qty.quantity) || 0) * (Number(l.rate) || 0) * 100) / 100
  const total = lines.reduce((s, l) => s + lineTotal(l), 0)
  const paidNumber = Number(paid) || 0
  // Blank = no transport cost recorded. Not part of `total`.
  const transportValue = transport.trim() === '' ? null : Number(transport)
  const transportCharge = transportValue !== null && transportValue > 0 ? transportValue : 0
  // What the customer owes for this invoice: products + transport.
  const grandTotal = Math.round((total + transportCharge) * 100) / 100

  const updateLine = (key: number, change: (l: Line) => Line) => setLines((all) => all.map((l) => (l.key === key ? change(l) : l)))

  const validate = () => {
    const next: Record<string, string> = {}
    if (!customerId) next.customer = 'Choose the customer'
    lines.forEach((l, i) => {
      if (!l.productId) next[`product-${i}`] = 'Choose a product'
      if (!(Number(l.qty.quantity) > 0)) next[`qty-${i}`] = `Enter the quantity in ${UNIT_LABEL[l.qty.unit]}`
      if (l.rate === '' || !(Number(l.rate) >= 0)) next[`rate-${i}`] = `Enter the price per ${UNIT_LABEL[l.qty.unit]}`
    })
    if (transportValue !== null && !(transportValue >= 0)) next.transport = 'Enter the transport cost, or leave it blank'
    if (paidNumber - grandTotal > 0.004) next.paid = transportCharge ? 'Paid now cannot be more than the grand total (products + transport)' : 'Paid now cannot be more than the invoice total'
    if (paidNumber > 0 && accountId === NO_ACCOUNT) next.account = 'Choose the account it was paid into'
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const submit = async (event?: { preventDefault: () => void }) => {
    event?.preventDefault()
    if (!validate()) return
    setBusy(true)
    const ok = await onSubmit({
      date,
      customer_id: customerId,
      nv_no: nvNo.trim() || null,
      truck_no: truckNo.trim() || null,
      transport_cost: transportValue,
      items: lines.map((l) => ({ product_id: l.productId, ...toPayload(l.qty), rate: Number(l.rate) })),
      paid_amount: paidNumber,
      paid_account_id: paidNumber > 0 ? accountId : null,
      notes: notes.trim() || undefined,
      reason: editing ? reason.trim() || undefined : undefined,
    })
    setBusy(false)
    if (ok && !editing) reset()
  }

  const [confirmDiscard, setConfirmDiscard] = useState(false)
  // A new invoice with anything typed, or a correction with a reason typed, is worth a prompt before it is thrown away.
  const dirty = editing
    ? reason.trim() !== ''
    : Boolean(customerId || nvNo.trim() || truckNo.trim() || transport.trim() || paid || notes.trim() || lines.length > 1 || lines.some((l) => l.productId || l.qty.quantity || l.rate))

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
        <h2 className="text-[0.9375rem] font-semibold leading-tight tracking-tight">{editing ? `Correct invoice ${editing.invoiceNo}` : `New export — ${invoiceNo}`}</h2>
      </header>
      <div className="p-3 sm:p-4">
      <p className="mb-5 px-1 text-sm text-muted-foreground">Each line is priced in its own unit, TON or Feet. The invoice adds to the customer's due.</p>
      <form onSubmit={submit} noValidate className="space-y-5 p-1">
        <section className={styles.formSection} aria-labelledby="exp-sec-sale">
          <h3 id="exp-sec-sale" className={styles.formSectionTitle}>Sale information</h3>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field required label="Date" htmlFor="exp-date">
              <DatePicker id="exp-date" value={date} max={todayISO()} onChange={setDate} />
            </Field>
            <Field required label="Customer" htmlFor="exp-customer" error={errors.customer}>
              <Select value={customerId} onValueChange={setCustomerId}>
                <SelectTrigger id="exp-customer" className="h-10 text-base">
                  <SelectValue placeholder="Choose a customer" />
                </SelectTrigger>
                <SelectContent>
                  {/* Empty first option: the field starts blank instead of showing the first customer. */}
                  <SelectItem value="">Choose a customer</SelectItem>
                  {customers.filter((c) => c.active !== false || c.id === customerId).map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {c.company ? ` - ${c.company}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {customers.length === 0 && (
                <p className="mt-1 text-2xs text-muted-foreground">
                  No customers yet — add them on the <Link to="/bhuiyantraders/customers" className="text-primary underline">Customers</Link> page.
                </p>
              )}
            </Field>
            <Field label="Invoice no." htmlFor="exp-invoice" hint={editing ? undefined : 'Assigned when saved'}>
              <Input id="exp-invoice" value={editing ? editing.invoiceNo : invoiceNo} readOnly tabIndex={-1} className="h-10 text-base bg-secondary/40 font-mono text-muted-foreground" />
            </Field>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="NV No. (optional)" htmlFor="exp-nv">
              <Input id="exp-nv" className="h-10 text-base" value={nvNo} maxLength={60} placeholder="e.g. NV-7781" onChange={(e) => setNvNo(e.target.value)} />
            </Field>
            <Field label="Truck No. (optional)" htmlFor="exp-truck">
              <Input id="exp-truck" className="h-10 text-base" value={truckNo} maxLength={40} placeholder="e.g. DHA-1234" onChange={(e) => setTruckNo(e.target.value)} />
            </Field>
          </div>
        </section>

        <section className={cn(styles.formSection, 'space-y-3')} aria-labelledby="exp-sec-items">
          <div className="flex items-center justify-between gap-2">
            <h3 id="exp-sec-items" className={cn(styles.formSectionTitle, 'mb-0')}>Items — quantity &amp; pricing</h3>
            <Button type="button" variant="secondary" size="sm" className="border border-primary-700" onClick={() => setLines((all) => [...all, newLine(defaultUnit)])}>
              <Plus />
              Add item
            </Button>
          </div>
          {lines.map((line, i) => {
            const product = products.find((p) => p.id === line.productId)
            const unit = UNIT_LABEL[line.qty.unit]
            return (
              <div key={line.key} className={cn(styles.lineCard, 'space-y-4')}>
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                  <Field required label={lines.length > 1 ? `Product · item ${i + 1}` : 'Product'} htmlFor={`exp-product-${line.key}`} error={errors[`product-${i}`]}>
                    <Select
                      value={line.productId}
                      onValueChange={(productId) =>
                        updateLine(line.key, (l) => ({
                          ...l,
                          productId,
                          rate: l.rateTouched ? l.rate : defaultRate(products.find((p) => p.id === productId), l.qty.unit),
                        }))
                      }
                    >
                      <SelectTrigger id={`exp-product-${line.key}`} className="h-10 text-base">
                        <SelectValue placeholder="Choose a product" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">Choose a product</SelectItem>
                        {productOptions.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                            {p.active ? '' : ' (inactive)'}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  </div>
                  {lines.length > 1 && (
                    <Button type="button" size="icon" variant="ghost" className="mb-0.5 text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label="Remove this item" onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
                <TonFeetFields
                  idPrefix={`exp-${line.key}`}
                  value={line.qty}
                  feetPerTon={feetPerTon}
                  error={errors[`qty-${i}`]}
                  onChange={(qty) =>
                    updateLine(line.key, (l) => ({
                      ...l,
                      qty,
                      // Switching the billed unit swaps to that unit's default rate, unless the user set one.
                      rate: qty.unit !== l.qty.unit && !l.rateTouched ? defaultRate(product, qty.unit) : l.rate,
                    }))
                  }
                  priceField={
                    <Field required label={`Price per ${unit}`} htmlFor={`exp-rate-${line.key}`} error={errors[`rate-${i}`]}>
                      <Input
                        id={`exp-rate-${line.key}`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="any"
                        placeholder="0"
                        className="h-10 text-base font-mono"
                        value={line.rate}
                        onChange={(e) => updateLine(line.key, (l) => ({ ...l, rate: e.target.value, rateTouched: true }))}
                      />
                    </Field>
                  }
                  trailing={
                    <div className="rounded-lg border border-border bg-background px-4 py-2 text-right sm:min-w-[12rem]">
                      <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Line total</p>
                      <p className="font-mono text-lg font-bold" aria-label="Line total">{formatCurrency(lineTotal(line))}</p>
                    </div>
                  }
                />
              </div>
            )
          })}
        </section>

        <section className={cn(styles.formSection, 'space-y-4')} aria-labelledby="exp-sec-total">
          <h3 id="exp-sec-total" className={cn(styles.formSectionTitle, 'mb-0')}>Payment &amp; total</h3>
          <div className="flex items-center justify-between rounded-lg border border-primary-700/40 bg-primary-700/5 px-4 py-3">
            <span className="text-sm font-medium">{transportCharge ? `Grand total (products ${formatCurrency(total)} + transport)` : 'Invoice total'}</span>
            <span className="font-mono text-2xl font-bold text-primary-700" aria-label={transportCharge ? 'Grand total' : 'Invoice total'}>{formatCurrency(grandTotal)}</span>
          </div>
          {/* Charged to the customer as its own ledger entry; never part of the product total or a Cash & Bank entry. */}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Transport cost (optional)"
              htmlFor="exp-transport"
              error={errors.transport}
              hint="Charged to the customer as a separate ledger entry and added to their due. Not posted to Cash & Bank."
            >
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-base text-muted-foreground" aria-hidden>
                  ৳
                </span>
                <Input
                  id="exp-transport"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  placeholder="0.00"
                  className="h-10 pl-7 text-base font-mono"
                  value={transport}
                  onChange={(e) => setTransport(e.target.value)}
                />
              </div>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Paid now (optional)" htmlFor="exp-paid" error={errors.paid} hint={paidNumber > 0 && paidNumber < grandTotal ? `Added to due: ${formatCurrency(grandTotal - paidNumber)}` : 'Leave blank if fully on credit'}>
              <Input id="exp-paid" type="number" inputMode="decimal" min={0} step="any" placeholder="0" className="h-10 text-base font-mono" value={paid} onChange={(e) => setPaid(e.target.value)} />
            </Field>
            <Field label="Received into account" htmlFor="exp-account" error={errors.account}>
              <Select value={accountId} onValueChange={setAccountId}>
                <SelectTrigger id="exp-account" className="h-10 text-base">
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

          <Field label="Notes (optional)" htmlFor="exp-notes">
            <Textarea id="exp-notes" rows={3} className="text-base" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Delivery point, anything worth noting on the invoice" />
          </Field>
          {editing && (
            <Field label="Reason for the correction (optional)" htmlFor="exp-reason" hint="Kept in the audit history.">
              <Input id="exp-reason" className="h-10 text-base" value={reason} onChange={(e) => setReason(e.target.value)} />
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
                {editing ? 'Save correction' : `Record export — ${formatCurrency(grandTotal)}`}
              </Button>
      </footer>
    </section>
    <ConfirmDialog
      open={confirmDiscard}
      onOpenChange={setConfirmDiscard}
      title={editing ? 'Discard this correction?' : 'Discard this invoice?'}
      description="What you have typed so far will be lost. Nothing has been saved yet."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      onConfirm={discard}
    />
    </>
  )
}
