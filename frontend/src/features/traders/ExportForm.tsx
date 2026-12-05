import { useEffect, useMemo, useState } from 'react'
import { Plus, Receipt, Save, Trash2, UserPlus, X } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { DatePicker } from '@/components/ui/date-picker'
import { ComboBox } from '@/components/ui/combobox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Account, Customer, Product, TraderExport, TraderUnit } from '@/types'
import type { ExportInput } from '@/services/api/tradersService'
import { formatCurrency, todayISO } from '@/utils/format'
import { fromRecord, initialTonFeet, toPayload, UNIT_LABEL, type TonFeetState } from '@/utils/tonFeet'
import { TonFeetFields } from './TonFeetFields'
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
 */
export function ExportForm({
  editing,
  invoiceNo,
  customers,
  products,
  accounts,
  feetPerTon,
  defaultUnit,
  onCreateCustomer,
  onSubmit,
  onCancelEdit,
}: {
  editing: TraderExport | null
  invoiceNo: string
  customers: Customer[]
  products: Product[]
  accounts: Account[]
  feetPerTon: number
  defaultUnit: TraderUnit
  onCreateCustomer: (name: string, phone: string) => Promise<Customer | null>
  onSubmit: (input: ExportInput) => Promise<boolean>
  onCancelEdit: () => void
}) {
  const [date, setDate] = useState(todayISO())
  const [customerId, setCustomerId] = useState('')
  const [lines, setLines] = useState<Line[]>([newLine(defaultUnit)])
  const [paid, setPaid] = useState('')
  const [accountId, setAccountId] = useState(NO_ACCOUNT)
  const [notes, setNotes] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [newCustomer, setNewCustomer] = useState<{ name: string; phone: string } | null>(null)
  const [savingCustomer, setSavingCustomer] = useState(false)

  // Inactive products stay selectable only on an invoice that already uses them.
  const productOptions = useMemo(() => {
    const used = new Set(editing?.items.map((i) => i.productId) ?? [])
    return products.filter((p) => p.active || used.has(p.id))
  }, [products, editing])

  const reset = () => {
    setDate(todayISO())
    setCustomerId('')
    setLines([newLine(defaultUnit)])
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
    setLines(editing.items.map((i) => ({ key: nextKey++, productId: i.productId, qty: fromRecord(i), rate: String(i.rate), rateTouched: true })))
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

  const updateLine = (key: number, change: (l: Line) => Line) => setLines((all) => all.map((l) => (l.key === key ? change(l) : l)))

  const validate = () => {
    const next: Record<string, string> = {}
    if (!customerId) next.customer = 'Choose the customer'
    lines.forEach((l, i) => {
      if (!l.productId) next[`product-${i}`] = 'Choose a product'
      if (!(Number(l.qty.quantity) > 0)) next[`qty-${i}`] = `Enter the quantity in ${UNIT_LABEL[l.qty.unit]}`
      if (l.rate === '' || !(Number(l.rate) >= 0)) next[`rate-${i}`] = `Enter the price per ${UNIT_LABEL[l.qty.unit]}`
    })
    if (paidNumber > total) next.paid = 'Paid now cannot be more than the invoice total'
    if (paidNumber > 0 && accountId === NO_ACCOUNT) next.account = 'Choose the account it was paid into'
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!validate()) return
    setBusy(true)
    const ok = await onSubmit({
      date,
      customer_id: customerId,
      items: lines.map((l) => ({ product_id: l.productId, ...toPayload(l.qty), rate: Number(l.rate) })),
      paid_amount: paidNumber,
      paid_account_id: paidNumber > 0 ? accountId : null,
      notes: notes.trim() || undefined,
      reason: editing ? reason.trim() || undefined : undefined,
    })
    setBusy(false)
    if (ok && !editing) reset()
  }

  const addCustomer = async () => {
    if (!newCustomer?.name.trim()) return
    setSavingCustomer(true)
    const created = await onCreateCustomer(newCustomer.name.trim(), newCustomer.phone.trim())
    setSavingCustomer(false)
    if (created) {
      setCustomerId(created.id)
      setNewCustomer(null)
    }
  }

  return (
    <Section
      title={editing ? `Correct invoice ${editing.invoiceNo}` : `New export — ${invoiceNo}`}
      description="Each line is priced in its own unit, TON or Feet. The invoice adds to the customer's due."
      icon={Receipt}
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
          <Field label="Date" htmlFor="exp-date">
            <DatePicker id="exp-date" value={date} max={todayISO()} onChange={setDate} />
          </Field>
          <Field label="Customer" htmlFor="exp-customer" error={errors.customer}>
            <div className="flex gap-1.5">
              <ComboBox
                id="exp-customer"
                value={customerId}
                options={customers.filter((c) => c.active !== false || c.id === customerId).map((c) => ({ value: c.id, label: c.name, description: c.phone }))}
                onChange={setCustomerId}
                placeholder="Search or choose a customer"
                className="flex-1"
              />
              <Button type="button" variant="outline" size="sm" onClick={() => setNewCustomer({ name: '', phone: '' })} aria-label="Add a new customer">
                <UserPlus />
                New
              </Button>
            </div>
          </Field>
        </div>

        {newCustomer && (
          <div className={styles.lineCard}>
            <p className="mb-2 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">New customer</p>
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto]">
              <Input autoFocus placeholder="Customer name" value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} aria-label="New customer name" />
              <Input placeholder="Phone (optional)" value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} aria-label="New customer phone" />
              <Button type="button" size="sm" loading={savingCustomer} disabled={!newCustomer.name.trim()} onClick={addCustomer}>
                Add customer
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setNewCustomer(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Items</p>
          {lines.map((line, i) => {
            const product = products.find((p) => p.id === line.productId)
            return (
              <div key={line.key} className={styles.lineCard}>
                <div className="grid gap-3 sm:grid-cols-[1fr_10rem_auto]">
                  <Field label="Product" htmlFor={`exp-product-${line.key}`} error={errors[`product-${i}`]}>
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
                      <SelectTrigger id={`exp-product-${line.key}`}>
                        <SelectValue placeholder="Choose a product" />
                      </SelectTrigger>
                      <SelectContent>
                        {productOptions.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                            {p.active ? '' : ' (inactive)'}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label={`Price per ${UNIT_LABEL[line.qty.unit]}`} htmlFor={`exp-rate-${line.key}`} error={errors[`rate-${i}`]}>
                    <Input
                      id={`exp-rate-${line.key}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      placeholder="0"
                      value={line.rate}
                      onChange={(e) => updateLine(line.key, (l) => ({ ...l, rate: e.target.value, rateTouched: true }))}
                    />
                  </Field>
                  <div className="flex items-end justify-between gap-2 sm:flex-col sm:items-end">
                    <p className="font-mono text-[0.8125rem] font-semibold" aria-label="Line total">
                      {formatCurrency(lineTotal(line))}
                    </p>
                    {lines.length > 1 && (
                      <Button type="button" size="icon-sm" variant="ghost" className="hover:text-destructive" aria-label="Remove this item" onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))}>
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="mt-3">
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
                  />
                </div>
              </div>
            )
          })}
          <Button type="button" variant="ghost" size="sm" onClick={() => setLines((all) => [...all, newLine(defaultUnit)])}>
            <Plus />
            Add item
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Paid now (optional)" htmlFor="exp-paid" error={errors.paid} hint={paidNumber > 0 && paidNumber < total ? `Added to due: ${formatCurrency(total - paidNumber)}` : 'Leave blank if fully on credit'}>
            <Input id="exp-paid" type="number" inputMode="decimal" min={0} step="any" placeholder="0" value={paid} onChange={(e) => setPaid(e.target.value)} />
          </Field>
          <Field label="Received into account" htmlFor="exp-account" error={errors.account}>
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger id="exp-account">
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
          <Textarea id="exp-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Truck, delivery point, anything worth noting on the invoice" />
        </Field>
        {editing && (
          <Field label="Reason for the correction (optional)" htmlFor="exp-reason" hint="Kept in the audit history.">
            <Input id="exp-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}

        <div className="flex items-center justify-between rounded-lg border border-border bg-secondary/40 px-3 py-2 text-[0.8125rem]">
          <span className="text-muted-foreground">Invoice total</span>
          <span className="font-mono text-base font-bold">{formatCurrency(total)}</span>
        </div>

        <Button type="submit" className="w-full" loading={busy}>
          <Save />
          {editing ? 'Save correction' : `Record export — ${formatCurrency(total)}`}
        </Button>
      </form>
    </Section>
  )
}
