import { useEffect, useMemo, useRef, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { toast } from 'sonner'
import { Ban, ChevronDown, Coins, FileText, FileType, Landmark, Pencil, Printer, ReceiptText, Save, Search, Undo2 } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { StatCard, StatGrid } from '@/components/StatCard'
import { EmptyState } from '@/components/EmptyState'
import { PageSkeleton } from '@/components/PageSkeleton'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ReasonDialog } from '@/components/ReasonDialog'
import { ExportMenu } from '@/components/ExportMenu'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/misc'
import { DatePicker } from '@/components/ui/date-picker'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { usePrint, printPayloadToCsv, type PrintPayload } from '@/features/reports/PrintSheet'
import { usePageHeader } from '@/hooks/usePageHeader'
import { useCompanyProfile } from '@/hooks/useCompanyProfile'
import companySeal from '@/assets/company-seal.webp'
import type { MoneyReceiptInput } from '@/services/api/tradersService'
import type { Account, Customer, ID, MoneyReceiptMethod, MoneyReceiptStatus, TraderMoneyReceipt } from '@/types'
import { amountToWords } from '@/utils/amountInWords'
import { downloadTextFile } from '@/utils/download'
import { formatCurrency, formatDate, formatTransportCost, todayISO } from '@/utils/format'
import { parseTransportInput, receiptGrandTotal, receiptTransport } from '@/features/receipts/receiptTotals'
import { inRange } from '@/utils/tradersReports'
import { cn } from '@/utils/cn'
import styles from '@/features/traders/traders.module.css'

const ALL = '__all__'

const STATUS: Record<MoneyReceiptStatus, { label: string; variant: 'outline' | 'success' | 'destructive' }> = {
  pending: { label: 'Pending deposit', variant: 'outline' },
  posted: { label: 'Posted', variant: 'success' },
  cancelled: { label: 'Cancelled', variant: 'destructive' },
  bounced: { label: 'Cheque bounced', variant: 'destructive' },
}

interface FormState {
  date: string
  customerId: string
  description: string
  amount: string
  /** Bhuiyan Traders only; blank = none. */
  transportCost: string
  method: MoneyReceiptMethod
  bankName: string
  chequeNo: string
  chequeDate: string
}

const blank = (): FormState => ({ date: todayISO(), customerId: '', description: '', amount: '', transportCost: '', method: 'cash', bankName: '', chequeNo: '', chequeDate: '' })

/** What a company's Money Receipts screen needs — Traders and Industry each supply their own. */
export interface MoneyReceiptsSource {
  loading: boolean
  data: {
    customers: Customer[]
    accounts: Account[]
    moneyReceipts: TraderMoneyReceipt[]
    /** Printed-document brand; omit to print under Bhuiyan Industry's own profile. */
    profile?: PrintPayload['brand']
    settings: { pdfFooterNote?: string }
  }
  /** Runs a write, reloads, toasts; resolves false on failure. */
  save: (write: () => Promise<unknown>, success?: string) => Promise<boolean>
  api: {
    createReceipt: (r: MoneyReceiptInput) => Promise<unknown>
    updateReceipt: (id: ID, r: MoneyReceiptInput) => Promise<unknown>
    postReceipt: (id: ID, accountId: ID, date: string) => Promise<unknown>
    cancelReceipt: (id: ID, reason?: string) => Promise<unknown>
    bounceReceipt: (id: ID, reason?: string) => Promise<unknown>
    nextReceiptNo: (date: string) => Promise<string>
  }
  perms: { create: boolean; edit: boolean; reverse: boolean }
  /** File-name prefix for the CSV export, e.g. bhuiyan-traders. */
  filePrefix: string
  /**
   * Offer the blank, hand-filled receipt pad. Printed under `data.profile`
   * (Bhuiyan Traders) or, when that is omitted, Bhuiyan Industry's own
   * letterhead and seal.
   */
  blankTemplate?: boolean
  /**
   * Offer the optional Transport Cost (both businesses turn it on). The
   * customer pays amount + transport = Grand Total.
   */
  transportCost?: boolean
}

/**
 * Money Receipts — shared by Bhuiyan Traders and Bhuiyan Industry.
 *
 * A receipt credits the customer straight away (their due drops, or an
 * advance appears) but does NOT touch the Cash & Bank Ledger. When the money
 * is actually deposited, "Post to Cash/Bank" writes the one Cash In — linked
 * to the same customer payment, never a second one. Cancelling, or marking a
 * cheque bounced, reverses the customer credit (and the Cash In, if posted).
 */
export function MoneyReceiptsView({ source }: { source: MoneyReceiptsSource }) {
  const { data, loading, save } = source
  const tradersService = source.api
  const { print } = usePrint()
  // Bhuiyan Industry's own letterhead, for the Word template when the screen
  // has no brand of its own (the printed one falls back to it by itself).
  const { profile: ownProfile } = useCompanyProfile()
  const { create: canCreate, edit: canEdit, reverse: canReverse } = source.perms
  // The form offers a transport cost only with the switch on.
  const withTransport = Boolean(source.transportCost)
  // The register shows Transport / Grand total columns with the switch on, or
  // — with it off — while receipts saved earlier with transport exist, so the
  // rows always add up to the totals and to what was posted to Cash/Bank.
  const transportColumns = withTransport || data.moneyReceipts.some((r) => receiptTransport(r) > 0)
  // With transport, figures keep their paisa (a typed ৳250.50 is never shown
  // as ৳251), so Amount + Transport always visibly adds up to the Grand Total.
  const money = (n: number) => (transportColumns ? formatTransportCost(n) : formatCurrency(n))

  const [form, setForm] = useState<FormState>(blank)
  const [editing, setEditing] = useState<TraderMoneyReceipt | null>(null)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
  const [busy, setBusy] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [nextNo, setNextNo] = useState('')

  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [customerFilter, setCustomerFilter] = useState(ALL)
  const [methodFilter, setMethodFilter] = useState(ALL)
  const [statusFilter, setStatusFilter] = useState(ALL)

  const [posting, setPosting] = useState<{ receipt: TraderMoneyReceipt; accountId: string; date: string } | null>(null)
  const [reversing, setReversing] = useState<{ receipt: TraderMoneyReceipt; status: 'cancelled' | 'bounced' } | null>(null)

  useEffect(() => {
    if (!canCreate) return
    tradersService.nextReceiptNo(form.date || todayISO()).then(setNextNo).catch(() => setNextNo(''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canCreate, form.date, data.moneyReceipts.length])

  const customerName = (id: string) => data.customers.find((c) => c.id === id)?.name ?? '—'
  const accountName = (id?: string | null) => data.accounts.find((a) => a.id === id)?.name ?? '—'

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return data.moneyReceipts.filter((r) => {
      if (!inRange(r.date, from || undefined, to || undefined)) return false
      if (customerFilter !== ALL && r.customerId !== customerFilter) return false
      if (methodFilter !== ALL && r.method !== methodFilter) return false
      if (statusFilter !== ALL && r.status !== statusFilter) return false
      if (!needle) return true
      return [r.receiptNo, r.chequeNo ?? '', customerName(r.customerId), r.bankName ?? ''].some((v) => v.toLowerCase().includes(needle))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.moneyReceipts, data.customers, search, from, to, customerFilter, methodFilter, statusFilter])

  const live = (r: TraderMoneyReceipt) => r.status === 'pending' || r.status === 'posted'
  const totals = useMemo(() => {
    // Grand Totals — what was handed over and what posting deposits. Industry
    // receipts have no transport, so for them this is the amount as before.
    const sum = (rows: TraderMoneyReceipt[]) => rows.reduce((s, r) => s + receiptGrandTotal(r), 0)
    const liveRows = filtered.filter(live)
    return {
      received: sum(liveRows),
      receivedAmount: liveRows.reduce((s, r) => s + r.amount, 0),
      receivedTransport: liveRows.reduce((s, r) => s + receiptTransport(r), 0),
      pending: sum(filtered.filter((r) => r.status === 'pending')),
      posted: sum(filtered.filter((r) => r.status === 'posted')),
      pendingCount: filtered.filter((r) => r.status === 'pending').length,
    }
  }, [filtered])

  usePageHeader({ title: 'Money Receipts', description: 'Money received from customers.' })

  // The form sits on the page; loading a record for editing brings it into view.
  const cardRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (editing) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [editing])

  if (loading) return <PageSkeleton />

  const startEdit = (r: TraderMoneyReceipt) => {
    setEditing(r)
    setErrors({})
    setForm({
      date: r.date, customerId: r.customerId, description: r.description ?? '', amount: String(r.amount),
      transportCost: receiptTransport(r) ? String(r.transportCost) : '', method: r.method,
      bankName: r.bankName ?? '', chequeNo: r.chequeNo ?? '', chequeDate: r.chequeDate ?? '',
    })
  }

  const resetForm = () => { setEditing(null); setErrors({}); setForm(blank()) }

  // Anything typed into a new receipt, or any change to one being edited, is worth a prompt before it is thrown away.
  const formDirty = (() => {
    const base: FormState = editing
      ? { date: editing.date, customerId: editing.customerId, description: editing.description ?? '', amount: String(editing.amount), transportCost: receiptTransport(editing) ? String(editing.transportCost) : '', method: editing.method, bankName: editing.bankName ?? '', chequeNo: editing.chequeNo ?? '', chequeDate: editing.chequeDate ?? '' }
      : { ...blank(), date: form.date }
    return (Object.keys(base) as (keyof FormState)[]).some((k) => base[k] !== form[k])
  })()
  const requestClose = () => {
    if (busy) return
    if (formDirty) setConfirmDiscard(true)
    else resetForm()
  }

  const submit = async (event?: { preventDefault: () => void }) => {
    event?.preventDefault()
    const next: typeof errors = {}
    if (!form.customerId) next.customerId = 'Choose the customer'
    if (!(Number(form.amount) > 0)) next.amount = 'Enter the amount received'
    if (!form.date) next.date = 'Choose the date'
    const transport = withTransport ? parseTransportInput(form.transportCost) : null
    if (transport !== null && Number.isNaN(transport)) next.transportCost = 'Enter a transport cost of 0 or more'
    // Cheque details are optional: a cheque can be recorded before they are known.
    setErrors(next)
    if (Object.keys(next).length) return

    const input: MoneyReceiptInput = {
      date: form.date,
      description: form.description.trim() || undefined,
      amount: Number(form.amount),
      // Sent only when the screen offers it; null clears it.
      ...(withTransport ? { transport_cost: transport } : {}),
      method: form.method,
      // Blank cheque details are sent as null (not given), so an edit can clear them too.
      ...(form.method === 'cheque' ? { bank_name: form.bankName.trim() || null, cheque_no: form.chequeNo.trim() || null, cheque_date: form.chequeDate || null } : {}),
    }
    setBusy(true)
    const ok = editing
      ? await save(() => tradersService.updateReceipt(editing.id, input), `Receipt ${editing.receiptNo} updated`)
      : await save(() => tradersService.createReceipt({ ...input, customer_id: form.customerId }), 'Money receipt recorded — pending deposit')
    setBusy(false)
    if (ok) resetForm()
  }

  const receiptPdf = (r: TraderMoneyReceipt): PrintPayload => {
    const customer = data.customers.find((c) => c.id === r.customerId)
    const transport = receiptTransport(r)
    const grand = receiptGrandTotal(r)
    const meta = [
      { label: 'Receipt no.', value: r.receiptNo },
      { label: 'Date', value: formatDate(r.date) },
      { label: 'Payment method', value: r.method === 'cheque' ? 'Cheque' : 'Cash' },
      { label: 'Status', value: STATUS[r.status].label },
    ]
    if (r.method === 'cheque') {
      meta.push({ label: 'Bank', value: r.bankName ?? '—' }, { label: 'Cheque no.', value: r.chequeNo ?? '—' }, { label: 'Cheque date', value: r.chequeDate ? formatDate(r.chequeDate) : '—' })
    }
    if (r.status === 'posted') meta.push({ label: 'Deposited to', value: `${accountName(r.postedAccountId)}${r.postedDate ? `, ${formatDate(r.postedDate)}` : ''}` })
    return {
      title: 'Money Receipt',
      subtitle: r.receiptNo,
      brand: data.profile,
      meta,
      party: { name: customer?.name ?? '—', details: [customer?.company, customer?.phone, customer?.address].filter((v): v is string => Boolean(v)) },
      columns: [
        { key: 'details', label: 'Received for' },
        { key: 'amount', label: 'Amount', align: 'right' },
      ],
      rows: [
        { details: r.description || (transport ? 'Receipt amount' : 'Payment received'), amount: money(r.amount) },
        ...(transport ? [{ details: 'Transport cost', amount: money(transport) }] : []),
      ],
      totals: { details: transport ? 'Grand total' : 'Total received', amount: money(grand) },
      // In words: the Grand Total — everything the customer handed over.
      balance: { label: transport ? 'Grand total received' : 'Amount received', amount: money(grand), words: amountToWords(grand, { paisa: transportColumns }) },
      footnote: [
        r.method === 'cheque' ? 'Received by cheque — subject to clearance.' : null,
        transport ? `Grand total = receipt amount ${money(r.amount)} + transport cost ${money(transport)}.` : null,
        r.status === 'cancelled' || r.status === 'bounced' ? `This receipt is ${STATUS[r.status].label.toLowerCase()}${r.statusReason ? `: ${r.statusReason}` : ''}.` : null,
        data.settings.pdfFooterNote || null,
      ].filter(Boolean).join(' '),
    }
  }

  const registerPdf = (): PrintPayload => ({
    title: 'Money Receipt Register',
    subtitle: from || to ? `${from ? formatDate(from) : '…'} – ${to ? formatDate(to) : '…'}` : 'All dates',
    brand: data.profile,
    columns: [
      { key: 'no', label: 'Receipt no.' },
      { key: 'date', label: 'Date' },
      { key: 'customer', label: 'Customer' },
      { key: 'method', label: 'Method' },
      { key: 'cheque', label: 'Cheque / bank' },
      { key: 'status', label: 'Status' },
      { key: 'amount', label: 'Amount', align: 'right' },
      ...(transportColumns
        ? [{ key: 'transport', label: 'Transport', align: 'right' as const }, { key: 'grand', label: 'Grand total', align: 'right' as const }]
        : []),
    ],
    rows: filtered.map((r) => ({
      no: r.receiptNo,
      date: formatDate(r.date),
      customer: customerName(r.customerId),
      method: r.method === 'cheque' ? 'Cheque' : 'Cash',
      cheque: r.method === 'cheque' ? [r.chequeNo, r.bankName].filter(Boolean).join(' · ') : '',
      status: STATUS[r.status].label,
      amount: money(r.amount),
      ...(transportColumns ? { transport: receiptTransport(r) ? money(receiptTransport(r)) : '—', grand: money(receiptGrandTotal(r)) } : {}),
    })),
    totals: transportColumns
      ? { no: 'Received (excl. cancelled/bounced)', amount: money(totals.receivedAmount), transport: money(totals.receivedTransport), grand: money(totals.received) }
      : { no: 'Received (excl. cancelled/bounced)', amount: formatCurrency(totals.received) },
    footnote: data.settings.pdfFooterNote || undefined,
  })

  // The form's live figures. An invalid transport entry counts as none here;
  // submitting shows the error instead.
  const formAmount = Number(form.amount) || 0
  const formTransport = withTransport ? receiptTransport({ transportCost: parseTransportInput(form.transportCost) }) : 0
  const formGrand = receiptGrandTotal({ amount: formAmount, transportCost: formTransport })

  const filtersActive = Boolean(search || from || to || customerFilter !== ALL || methodFilter !== ALL || statusFilter !== ALL)
  const showForm = canCreate || (editing && canEdit)

  return (
    <div className="space-y-4">
      <StatGrid columns={4}>
        <StatCard label="Receipts" icon={ReceiptText} accent="primary" value={<span className="text-2xl font-bold">{filtered.length}</span>} footer={<span className="text-2xs text-muted-foreground">{filtersActive ? 'Matching the filters' : 'All receipts'}</span>} />
        <StatCard label="Received" icon={Coins} accent="brass" value={<span className="font-mono text-2xl font-bold">{money(totals.received)}</span>} footer={<span className="text-2xs text-muted-foreground">{transportColumns && totals.receivedTransport > 0 ? `Grand total · incl. ${money(totals.receivedTransport)} transport` : 'Excludes cancelled / bounced'}</span>} />
        <StatCard label="Pending deposit" icon={FileText} value={<span className="font-mono text-2xl font-bold">{money(totals.pending)}</span>} footer={<span className="text-2xs text-muted-foreground">{totals.pendingCount} not yet in Cash/Bank</span>} />
        <StatCard label="Posted to Cash/Bank" icon={Landmark} accent="success" value={<span className="font-mono text-2xl font-bold">{money(totals.posted)}</span>} />
      </StatGrid>

      {showForm && (
        <section ref={cardRef} className="scroll-mt-4 min-w-0 rounded-xl border border-border bg-card shadow-card">
          <header className="border-b border-border px-4 py-3">
            <h2 className="text-[0.9375rem] font-semibold leading-tight tracking-tight">{editing ? `Edit receipt — ${editing.receiptNo}` : `New money receipt${nextNo ? ` — ${nextNo}` : ''}`}</h2>
          </header>
          <div className="p-3 sm:p-4">
          <p className="mb-5 px-1 text-sm text-muted-foreground">
            Credits the customer now. The amount is added to the Cash &amp; Bank Ledger only when you post it.
            {withTransport && ' A transport cost is charged to the customer and paid with this receipt, so their due drops by the receipt amount only.'}
          </p>
          <form onSubmit={submit} noValidate className="space-y-5 p-1">
            <section className={styles.formSection} aria-labelledby="mr-sec-info">
              <h3 id="mr-sec-info" className={styles.formSectionTitle}>Receipt information</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field required label="Date" htmlFor="mr-date" error={errors.date}>
                  <DatePicker id="mr-date" value={form.date} max={todayISO()} onChange={(date) => setForm({ ...form, date })} />
                </Field>
                <Field required label="Customer" htmlFor="mr-customer" error={errors.customerId} hint={editing ? 'The customer of a receipt cannot change' : undefined}>
                  <Select value={form.customerId} onValueChange={(customerId) => setForm({ ...form, customerId })} disabled={Boolean(editing)}>
                    <SelectTrigger id="mr-customer" className="h-10 text-base"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">Choose a customer</SelectItem>
                      {data.customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}{c.company ? ` - ${c.company}` : ''}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            </section>

            <section className={cn(styles.formSection, 'space-y-3')} aria-labelledby="mr-sec-pay">
              <h3 id="mr-sec-pay" className={cn(styles.formSectionTitle, 'mb-0')}>Amount &amp; payment method</h3>
              <div className={cn(styles.lineCard, 'space-y-4')}>
                <div className={cn('grid gap-4 sm:grid-cols-2', withTransport && 'lg:grid-cols-3')}>
                  <Field required label={withTransport ? 'Receipt amount (৳)' : 'Amount (৳)'} htmlFor="mr-amount" error={errors.amount}>
                    <Input id="mr-amount" type="number" inputMode="decimal" min={0} step="any" placeholder="0" className="h-10 text-base font-mono" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
                  </Field>
                  {withTransport && (
                    <Field label="Transport Cost (৳)" htmlFor="mr-transport" error={errors.transportCost} hint="Optional — charged to the customer and paid with this receipt">
                      <Input id="mr-transport" type="number" inputMode="decimal" min={0} step="any" placeholder="0" className="h-10 text-base font-mono" value={form.transportCost} onChange={(e) => setForm({ ...form, transportCost: e.target.value })} />
                    </Field>
                  )}
                  <Field required label="Payment method" htmlFor="mr-method">
                    <Select value={form.method} onValueChange={(method) => setForm({ ...form, method: method as MoneyReceiptMethod })}>
                      <SelectTrigger id="mr-method" className="h-10 text-base"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="cash">Cash</SelectItem>
                        <SelectItem value="cheque">Cheque</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                {form.method === 'cheque' && (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <Field label="Bank name (optional)" htmlFor="mr-bank" error={errors.bankName}>
                      <Input id="mr-bank" className="h-10 text-base" value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} placeholder="Eastern Bank" />
                    </Field>
                    <Field label="Cheque number (optional)" htmlFor="mr-cheque" error={errors.chequeNo}>
                      <Input id="mr-cheque" className="h-10 text-base font-mono" value={form.chequeNo} onChange={(e) => setForm({ ...form, chequeNo: e.target.value })} />
                    </Field>
                    <Field label="Cheque date (optional)" htmlFor="mr-cheque-date" error={errors.chequeDate}>
                      <DatePicker id="mr-cheque-date" value={form.chequeDate} onChange={(chequeDate) => setForm({ ...form, chequeDate })} />
                    </Field>
                  </div>
                )}
              </div>
            </section>

            <section className={cn(styles.formSection, 'space-y-4')} aria-labelledby="mr-sec-total">
              <h3 id="mr-sec-total" className={cn(styles.formSectionTitle, 'mb-0')}>Total &amp; details</h3>
              {withTransport && (
                <dl className="space-y-1.5 rounded-lg border border-border px-4 py-3 text-sm">
                  <div className="flex items-center justify-between">
                    <dt className="text-muted-foreground">Receipt amount</dt>
                    <dd className="font-mono">{money(formAmount)}</dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-muted-foreground">Transport cost</dt>
                    <dd className="font-mono">{formTransport ? money(formTransport) : '—'}</dd>
                  </div>
                </dl>
              )}
              <div className="flex items-center justify-between rounded-lg border border-primary-700/40 bg-primary-700/5 px-4 py-3">
                <span>
                  <span className="block text-sm font-medium">{withTransport ? 'Grand total' : 'Amount received'}</span>
                  <span className="block text-2xs text-muted-foreground">{form.method === 'cheque' ? 'By cheque — subject to clearance' : 'In cash'}</span>
                </span>
                <span className="font-mono text-2xl font-bold text-primary-700">{money(formGrand)}</span>
              </div>
              {!withTransport && editing && receiptTransport(editing) > 0 && (
                <p className="px-1 text-2xs text-muted-foreground">
                  This receipt was saved earlier with a transport cost of {money(receiptTransport(editing))}. It is kept as it is and is not changed by this edit.
                </p>
              )}
              <Field label="Details (optional)" htmlFor="mr-details">
                <Input id="mr-details" className="h-10 text-base" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Advance for next load" />
              </Field>
            </section>

            {/* Enter in a field still submits; the visible button is below. */}
            <button type="submit" hidden />
          </form>
          </div>
          <footer className="flex flex-col-reverse gap-2 border-t border-border px-3 py-3 sm:flex-row sm:justify-end sm:px-4 [&>*]:w-full sm:[&>*]:w-auto">
                  {(editing || formDirty) && (
<Button variant="ghost" onClick={requestClose} disabled={busy}>
                    Cancel
                  </Button>
)}
                  <Button loading={busy} onClick={submit}>
                    <Save />
                    {editing ? 'Save receipt' : `Record receipt${formGrand > 0 ? ` — ${money(formGrand)}` : ''}`}
                  </Button>
          </footer>
        </section>
      )}
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={editing ? 'Discard these changes?' : 'Discard this receipt?'}
        description="What you have typed so far will be lost. Nothing has been saved yet."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => { setConfirmDiscard(false); resetForm() }}
      />

      <Section
        title="Money receipt register"
        description={`${filtered.length} of ${data.moneyReceipts.length} receipts${filtersActive ? ' · filtered' : ''}`}
        noPadding
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {source.blankTemplate && (
              // The blank pad to fill in by hand — nothing from any receipt goes on it.
              // A recorded receipt prints from its own row (Receipt PDF).
              <BlankTemplateMenu
                onPrint={() => print({ template: 'blank-money-receipt', brand: data.profile, footnote: data.settings.pdfFooterNote || undefined })}
                onWord={() =>
                  data.profile
                    ? downloadWord(data.profile, data.settings.pdfFooterNote || undefined)
                    // Industry: its profile under its seal, as its printed letterhead shows it.
                    : downloadWord({ ...ownProfile, logoUrl: null }, data.settings.pdfFooterNote || undefined, companySeal)
                }
              />
            )}
            <ExportMenu variant="default" disabled={filtered.length === 0} onPdf={() => print(registerPdf())} onCsv={() => downloadTextFile(`${source.filePrefix}-money-receipts-${todayISO()}.csv`, printPayloadToCsv(registerPdf()), 'text/csv;charset=utf-8;')} />
          </div>
        }
      >
        <div className="grid gap-2 border-b border-border bg-secondary/30 p-3 sm:grid-cols-2 xl:grid-cols-[minmax(14rem,1.3fr)_minmax(14rem,1.2fr)_1fr_8rem_9rem_auto] [&>*]:min-w-0">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Receipt no., cheque no., customer" className="pl-8" aria-label="Search receipts" />
          </div>
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} aria-label="Date range" />
          <Select value={customerFilter} onValueChange={setCustomerFilter}>
            <SelectTrigger id="mr-filter-customer"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All customers</SelectItem>
              {data.customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={methodFilter} onValueChange={setMethodFilter}>
            <SelectTrigger id="mr-filter-method"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Cash &amp; cheque</SelectItem>
              <SelectItem value="cash">Cash</SelectItem>
              <SelectItem value="cheque">Cheque</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger id="mr-filter-status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any status</SelectItem>
              {(Object.keys(STATUS) as MoneyReceiptStatus[]).map((s) => <SelectItem key={s} value={s}>{STATUS[s].label}</SelectItem>)}
            </SelectContent>
          </Select>
          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setFrom(''); setTo(''); setCustomerFilter(ALL); setMethodFilter(ALL); setStatusFilter(ALL) }}>Clear</Button>
          )}
        </div>

        {filtered.length === 0 ? (
          <EmptyState icon={ReceiptText} size="sm" title={data.moneyReceipts.length ? 'No receipts match these filters' : 'No money receipts yet'} description={data.moneyReceipts.length ? 'Widen the date range or clear the search.' : 'Record the first receipt above.'} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Receipt no.</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Cheque / bank</TableHead>
                <TableHead numeric>Amount</TableHead>
                {transportColumns && <TableHead numeric>Transport</TableHead>}
                {transportColumns && <TableHead numeric>Grand total</TableHead>}
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r) => (
                <TableRow key={r.id} data-state={editing?.id === r.id ? 'selected' : undefined}>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{r.receiptNo}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(r.date)}</TableCell>
                  <TableCell className="font-medium">{customerName(r.customerId)}</TableCell>
                  <TableCell>{r.method === 'cheque' ? 'Cheque' : 'Cash'}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {r.method === 'cheque' ? (
                      <>
                        <span className="font-mono text-xs text-foreground">{r.chequeNo || '—'}</span>
                        <span className="block text-2xs">{[r.bankName, r.chequeDate ? formatDate(r.chequeDate) : null].filter(Boolean).join(' · ')}</span>
                      </>
                    ) : '—'}
                  </TableCell>
                  <TableCell numeric className={live(r) ? (transportColumns ? undefined : 'font-semibold') : 'text-muted-foreground line-through'}>{money(r.amount)}</TableCell>
                  {transportColumns && (
                    <TableCell numeric className={live(r) ? undefined : 'text-muted-foreground line-through'}>{receiptTransport(r) ? money(receiptTransport(r)) : '—'}</TableCell>
                  )}
                  {transportColumns && (
                    <TableCell numeric className={live(r) ? 'font-semibold' : 'text-muted-foreground line-through'}>{money(receiptGrandTotal(r))}</TableCell>
                  )}
                  <TableCell>
                    <Badge variant={STATUS[r.status].variant}>{STATUS[r.status].label}</Badge>
                    {r.status === 'posted' && <span className="block text-2xs text-muted-foreground">{accountName(r.postedAccountId)}</span>}
                    {r.statusReason && <span className="block max-w-[12rem] truncate text-2xs text-muted-foreground" title={r.statusReason}>{r.statusReason}</span>}
                  </TableCell>
                  <TableCell numeric>
                    <div className="flex items-center justify-end gap-1">
                      {r.status === 'pending' && canEdit && (
                        <Button size="sm" variant="secondary" className="border border-primary-700" onClick={() => setPosting({ receipt: r, accountId: data.accounts.find((a) => (r.method === 'cash' ? a.kind === 'cash' : a.kind === 'bank'))?.id ?? data.accounts[0]?.id ?? '', date: todayISO() })}>
                          <Landmark />
                          Post to Cash/Bank
                        </Button>
                      )}
                      <Button size="icon-sm" variant="ghost" aria-label={`Print receipt ${r.receiptNo}`} title="Receipt PDF" onClick={() => print(receiptPdf(r))}>
                        <FileText />
                      </Button>
                      {r.status === 'pending' && canEdit && (
                        <Button size="icon-sm" variant="ghost" aria-label={`Edit receipt ${r.receiptNo}`} onClick={() => startEdit(r)}>
                          <Pencil />
                        </Button>
                      )}
                      {live(r) && canReverse && r.method === 'cheque' && (
                        <Button size="icon-sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Mark cheque ${r.chequeNo || `of receipt ${r.receiptNo}`} bounced`} title="Cheque bounced" onClick={() => setReversing({ receipt: r, status: 'bounced' })}>
                          <Undo2 />
                        </Button>
                      )}
                      {live(r) && canReverse && (
                        <Button size="icon-sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Cancel receipt ${r.receiptNo}`} title="Cancel receipt" onClick={() => setReversing({ receipt: r, status: 'cancelled' })}>
                          <Ban />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <ConfirmDialog
        open={posting !== null}
        onOpenChange={(open) => !open && setPosting(null)}
        variant="success"
        title={posting ? `Post ${posting.receipt.receiptNo} to Cash/Bank` : ''}
        description={`Adds one Cash In to the chosen account for this receipt${posting && receiptTransport(posting.receipt) ? ' — the Grand Total, receipt amount plus transport cost' : ''}. The customer's balance does not change again — it was already credited when the receipt was recorded.`}
        confirmLabel="Post to Cash/Bank"
        confirmDisabled={!posting?.accountId || !posting?.date}
        onConfirm={async () => {
          if (!posting) return
          await save(() => tradersService.postReceipt(posting.receipt.id, posting.accountId, posting.date), `${posting.receipt.receiptNo} posted to ${accountName(posting.accountId)}`)
        }}
      >
        {posting && (
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field
              label={receiptTransport(posting.receipt) ? 'Grand total' : 'Amount'}
              htmlFor="mr-post-amount"
              hint={receiptTransport(posting.receipt) ? `${money(posting.receipt.amount)} + ${money(receiptTransport(posting.receipt))} transport` : undefined}
            >
              <Input id="mr-post-amount" value={money(receiptGrandTotal(posting.receipt))} disabled />
            </Field>
            <Field label="Into account" htmlFor="mr-post-account">
              <Select value={posting.accountId} onValueChange={(accountId) => setPosting({ ...posting, accountId })}>
                <SelectTrigger id="mr-post-account"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {data.accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Deposit date" htmlFor="mr-post-date">
              <DatePicker id="mr-post-date" value={posting.date} max={todayISO()} onChange={(date) => setPosting({ ...posting, date })} />
            </Field>
          </div>
        )}
      </ConfirmDialog>

      <ReasonDialog
        open={reversing !== null}
        onOpenChange={(open) => !open && setReversing(null)}
        title={reversing ? (reversing.status === 'bounced' ? `Cheque bounced — ${reversing.receipt.receiptNo}?` : `Cancel ${reversing.receipt.receiptNo}?`) : ''}
        description={
          reversing?.receipt.status === 'posted'
            ? "The customer's credit is reversed (their due goes back up) and the Cash In posted for this receipt is removed from the Cash & Bank Ledger. The receipt stays in the register."
            : "The customer's credit is reversed (their due goes back up). The receipt stays in the register."
        }
        confirmLabel={reversing?.status === 'bounced' ? 'Mark bounced' : 'Cancel receipt'}
        placeholder={reversing?.status === 'bounced' ? 'e.g. Insufficient funds' : 'e.g. Entered twice'}
        requireReason={reversing?.status === 'bounced'}
        onConfirm={async (reason) => {
          if (!reversing) return
          const { receipt, status } = reversing
          await save(
            () => (status === 'bounced' ? tradersService.bounceReceipt(receipt.id, reason) : tradersService.cancelReceipt(receipt.id, reason)),
            status === 'bounced' ? `${receipt.receiptNo} marked bounced` : `${receipt.receiptNo} cancelled`,
          )
        }}
      />
    </div>
  )
}

/**
 * The blank Money Receipt template, offered two ways: printed / saved as PDF
 * through the same print sheet as every document, or as an editable Word file.
 */
function BlankTemplateMenu({ onPrint, onWord }: { onPrint: () => void; onWord: () => void }) {
  const item = 'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[0.8125rem] outline-none focus:bg-accent'
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="outline" title="A blank money receipt to fill in by hand">
          <Printer />
          Blank receipt template
          <ChevronDown />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-50 w-56 rounded-lg border border-border bg-popover p-1 shadow-pop animate-in fade-in-0 zoom-in-95"
        >
          <DropdownMenu.Item onSelect={onPrint} className={item}>
            <FileText className="h-3.5 w-3.5" aria-hidden />
            Print / Save as PDF
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={onWord} className={item}>
            <FileType className="h-3.5 w-3.5" aria-hidden />
            Download Word (.docx)
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** The Word template; its builder loads only when it is asked for. */
function downloadWord(brand: PrintPayload['brand'], footnote?: string, mark?: string) {
  if (!brand) return
  import('@/features/receipts/blankReceiptDocx')
    .then(({ downloadBlankReceiptDocx }) => downloadBlankReceiptDocx(brand, footnote, mark))
    .catch(() => toast.error('Could not create the Word file. Please try again.'))
}
