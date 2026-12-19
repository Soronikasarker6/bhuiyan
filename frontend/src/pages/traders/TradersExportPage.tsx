import { Fragment, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ChevronDown, ChevronRight, Coins, FileText, HandCoins, Pencil, Receipt, Search, Trash2, Users, Wallet } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { StatCard, StatGrid } from '@/components/StatCard'
import { EmptyState } from '@/components/EmptyState'
import { PageSkeleton } from '@/components/PageSkeleton'
import { ExportMenu } from '@/components/ExportMenu'
import { ReasonDialog } from '@/components/ReasonDialog'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DatePicker } from '@/components/ui/date-picker'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ExportForm } from '@/features/traders/ExportForm'
import { StockShortageDialog } from '@/features/traders/StockShortageDialog'
import { QuantityText } from '@/features/traders/TonFeetFields'
import { useTradersData } from '@/features/traders/TradersData'
import { usePrint, printPayloadToCsv } from '@/features/reports/PrintSheet'
import { usePageHeader } from '@/hooks/usePageHeader'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { stockShortageOf, tradersService, type ExportInput, type StockShortageError } from '@/services/api/tradersService'
import type { TraderExport } from '@/types'
import { downloadTextFile } from '@/utils/download'
import { formatCurrency, formatDate, todayISO } from '@/utils/format'
import { customerDues, exportReport, exportTotals, inRange, invoicePayload, transportText } from '@/utils/tradersReports'
import { UNIT_LABEL } from '@/utils/tonFeet'

const ALL = '__all__'

/** /bhuiyantraders/export — Bhuiyan Traders' sales invoices and customer dues. */
export default function TradersExportPage() {
  const { data, loading, save, refresh } = useTradersData()
  const { print } = usePrint()
  const canCreate = usePermission(PERMISSIONS.TRADERS_EXPORT_CREATE)
  const canEdit = usePermission(PERMISSIONS.TRADERS_EXPORT_EDIT)
  const canDelete = usePermission(PERMISSIONS.TRADERS_EXPORT_DELETE)
  const canOverride = usePermission(PERMISSIONS.TRADERS_STOCK_OVERRIDE)

  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [customerFilter, setCustomerFilter] = useState(ALL)
  const [productFilter, setProductFilter] = useState(ALL)
  const [unitFilter, setUnitFilter] = useState(ALL)
  const [invoiceSearch, setInvoiceSearch] = useState('')
  const [editing, setEditing] = useState<TraderExport | null>(null)
  const [cancelling, setCancelling] = useState<TraderExport | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [invoiceNo, setInvoiceNo] = useState('')
  const [payment, setPayment] = useState<{ customerId: string; amount: string; date: string; accountId: string } | null>(null)
  // A save the server refused for lack of stock, waiting on the user's decision in the shortage dialog.
  const [shortage, setShortage] = useState<{ info: StockShortageError; override: (reason: string) => Promise<boolean>; settle: (saved: boolean) => void } | null>(null)

  // The next number is the server's to give; this only previews it on the form.
  useEffect(() => {
    if (!canCreate) return
    tradersService.nextInvoiceNo(todayISO()).then(setInvoiceNo).catch(() => setInvoiceNo(''))
  }, [canCreate, data.exports.length, data.settings.invoicePrefix])

  const customerName = (id: string) => data.customers.find((c) => c.id === id)?.name ?? '—'
  const productName = (id: string) => data.products.find((p) => p.id === id)?.name ?? '—'
  const brand = data.profile

  const filtered = useMemo(
    () =>
      data.exports.filter(
        (e) =>
          inRange(e.date, from || undefined, to || undefined) &&
          (customerFilter === ALL || e.customerId === customerFilter) &&
          (productFilter === ALL || e.items.some((i) => i.productId === productFilter)) &&
          (unitFilter === ALL || e.items.some((i) => i.unit === unitFilter)) &&
          (!invoiceSearch.trim() || [e.invoiceNo, e.nvNo, e.truckNo].some((v) => (v ?? '').toLowerCase().includes(invoiceSearch.trim().toLowerCase()))),
      ),
    [data.exports, from, to, customerFilter, productFilter, unitFilter, invoiceSearch],
  )
  const totals = useMemo(() => exportTotals(filtered), [filtered])
  const dues = useMemo(() => customerDues(data.customers, data.customerTransactions), [data.customers, data.customerTransactions])
  const outstanding = [...dues.entries()].filter(([, due]) => due > 0.004).sort((a, b) => b[1] - a[1])
  const totalDue = outstanding.reduce((s, [, d]) => s + d, 0)

  const rangeLabel = from || to ? `${from ? formatDate(from) : '…'} – ${to ? formatDate(to) : '…'}` : 'All dates'
  const filterLabel = [
    rangeLabel,
    customerFilter !== ALL ? customerName(customerFilter) : null,
    productFilter !== ALL ? productName(productFilter) : null,
    unitFilter !== ALL ? `billed in ${unitFilter === 'ton' ? 'TON' : 'Feet'}` : null,
    invoiceSearch.trim() ? `“${invoiceSearch.trim()}”` : null,
  ].filter(Boolean).join(' · ')
  const report = () => exportReport(filtered, data.customers, data.products, { rangeLabel: filterLabel, brand, footnote: data.settings.pdfFooterNote })

  /**
   * Saves the invoice. When the server refuses it for lack of stock, the
   * shortage dialog opens and this resolves only once the user has either
   * overridden it (authorized users, with a reason) or gone back to the form.
   */
  const saveExport = async (input: ExportInput): Promise<boolean> => {
    const target = editing
    const write = (body: ExportInput) => (target ? tradersService.updateExport(target.id, body) : tradersService.createExport(body))
    const success = target ? `Invoice ${target.invoiceNo} corrected` : 'Export recorded'
    try {
      await write(input)
    } catch (e) {
      const info = stockShortageOf(e)
      if (!info) {
        toast.error('Could not save', { description: e instanceof Error ? e.message : undefined })
        await refresh()
        return false
      }
      return new Promise<boolean>((settle) =>
        setShortage({
          info,
          settle,
          override: (reason) => save(() => write({ ...input, stock_override: true, stock_override_reason: reason }), `${success} — stock override recorded`),
        }),
      )
    }
    await refresh()
    toast.success(success)
    return true
  }

  usePageHeader({
    title: 'Export',
    description: 'Invoices billed per line in TON or Feet.',
  })

  if (loading) return <PageSkeleton />

  const filtersActive = Boolean(from || to || customerFilter !== ALL || productFilter !== ALL || unitFilter !== ALL || invoiceSearch.trim())

  return (
    <div className="space-y-4">
      <StatGrid columns={4}>
        <StatCard label="Invoices" icon={Receipt} accent="primary" value={<span className="text-2xl font-bold">{totals.count}</span>} footer={<span className="text-2xs text-muted-foreground">{rangeLabel}</span>} />
        <StatCard label="Sales value" icon={Coins} accent="brass" value={<span className="font-mono text-2xl font-bold">{formatCurrency(totals.value)}</span>} footer={<span className="text-2xs text-muted-foreground">TON {totals.billedTon.toLocaleString('en-US', { maximumFractionDigits: 3 })} · Feet {totals.billedFeet.toLocaleString('en-US', { maximumFractionDigits: 3 })} billed</span>} />
        <StatCard label="Paid at sale" icon={Wallet} accent="success" value={<span className="font-mono text-2xl font-bold">{formatCurrency(totals.paidNow)}</span>} />
        <StatCard label="Customer dues" icon={Users} value={<span className="font-mono text-2xl font-bold">{formatCurrency(totalDue)}</span>} footer={<span className="text-2xs text-muted-foreground">{outstanding.length} customers owe</span>} />
      </StatGrid>

      {(canCreate || (editing && canEdit)) && (
        <ExportForm
          open
          editing={editing}
          invoiceNo={invoiceNo || 'new invoice'}
          customers={data.customers}
          products={data.products}
          accounts={data.accounts}
          feetPerTon={data.settings.feetPerTon}
          defaultUnit={data.settings.defaultUnit}
          onCancelEdit={() => { setEditing(null) }}
          onSubmit={async (input) => {
            const ok = await saveExport(input)
            if (ok) { setEditing(null) }
            return ok
          }}
        />
      )}

      <Section title="Invoices" actions={<div className="flex flex-wrap items-center gap-2">
        <ExportMenu
          variant="default"
          disabled={filtered.length === 0}
          onPdf={() => print(report())}
          onCsv={() => downloadTextFile(`bhuiyan-traders-exports-${todayISO()}.csv`, printPayloadToCsv(report()), 'text/csv;charset=utf-8;')}
        /></div>} description={`${filtered.length} of ${data.exports.length} invoices${filtersActive ? ' · filtered' : ''}`} noPadding>
        <div className="grid gap-2 border-b border-border bg-secondary/30 p-3 sm:grid-cols-2 xl:grid-cols-[minmax(15rem,1.2fr)_1fr_1fr_9rem_9rem_auto] [&>*]:min-w-0">
          <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} aria-label="Date range" />
          <Select value={customerFilter} onValueChange={setCustomerFilter}>
            <SelectTrigger id="exp-filter-customer"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All customers</SelectItem>
              {data.customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={productFilter} onValueChange={setProductFilter}>
            <SelectTrigger id="exp-filter-product"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All products</SelectItem>
              {data.products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}{p.active ? '' : ' (inactive)'}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={unitFilter} onValueChange={setUnitFilter}>
            <SelectTrigger id="exp-filter-unit"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>TON &amp; Feet</SelectItem>
              <SelectItem value="ton">Billed in TON</SelectItem>
              <SelectItem value="feet">Billed in Feet</SelectItem>
            </SelectContent>
          </Select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={invoiceSearch} onChange={(e) => setInvoiceSearch(e.target.value)} placeholder="Invoice, NV or truck no." className="pl-8" aria-label="Search invoice number, NV No. or Truck No." />
          </div>
          {filtersActive && (
            <Button variant="ghost" size="sm" onClick={() => { setFrom(''); setTo(''); setCustomerFilter(ALL); setProductFilter(ALL); setUnitFilter(ALL); setInvoiceSearch('') }}>
              Clear
            </Button>
          )}
        </div>

        {filtered.length === 0 ? (
          <EmptyState icon={Receipt} size="sm" title={data.exports.length ? 'No invoices match these filters' : 'No exports yet'} description={data.exports.length ? 'Widen the date range or clear a filter.' : 'Record the first invoice above.'} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                <TableHead>Invoice</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>NV No.</TableHead>
                <TableHead>Truck No.</TableHead>
                <TableHead>Items</TableHead>
                <TableHead numeric>Total</TableHead>
                <TableHead numeric>Paid at sale</TableHead>
                <TableHead numeric title="Recorded separately — not part of the invoice total">Transport</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((e) => {
                const open = expanded === e.id
                return (
                  <Fragment key={e.id}>
                    <TableRow className="cursor-pointer" onClick={() => setExpanded(open ? null : e.id)} data-state={editing?.id === e.id ? 'selected' : undefined}>
                      <TableCell>{open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs font-medium">{e.invoiceNo}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(e.date)}</TableCell>
                      <TableCell className="font-medium">{customerName(e.customerId)}</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{e.nvNo || <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{e.truckNo || <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="max-w-[16rem] truncate text-muted-foreground">
                        {e.items.length === 1 ? productName(e.items[0]!.productId) : `${e.items.length} items`}
                      </TableCell>
                      <TableCell numeric className="font-semibold">{formatCurrency(e.total)}</TableCell>
                      <TableCell numeric>{e.paidAmount > 0 ? formatCurrency(e.paidAmount) : <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell numeric>{e.transportCost ? transportText(e) : <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell numeric onClick={(ev) => ev.stopPropagation()}>
                        <div className="flex justify-end gap-1">
                          <Button size="icon-sm" variant="ghost" aria-label={`Print invoice ${e.invoiceNo}`} onClick={() => print(invoicePayload(e, data.customers.find((c) => c.id === e.customerId), data.products, { brand, footnote: data.settings.pdfFooterNote }))}>
                            <FileText />
                          </Button>
                          {canEdit && (
                            <Button size="icon-sm" variant="ghost" aria-label={`Edit invoice ${e.invoiceNo}`} onClick={() => { setEditing(e) }}>
                              <Pencil />
                            </Button>
                          )}
                          {canDelete && (
                            <Button size="icon-sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Cancel invoice ${e.invoiceNo}`} onClick={() => setCancelling(e)}>
                              <Trash2 />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell />
                        <TableCell colSpan={10} className="bg-secondary/30 p-3">
                          <ul className="space-y-1 text-[0.8125rem]">
                            {e.items.map((item) => (
                              <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-2">
                                <span className="font-medium">{productName(item.productId)}</span>
                                <QuantityText unit={item.unit} ton={item.ton} feet={item.feet} tonEstimated={item.tonEstimated} feetEstimated={item.feetEstimated} />
                                <span className="text-muted-foreground">× {formatCurrency(item.rate)}/{UNIT_LABEL[item.unit]}</span>
                                <span className="font-mono font-semibold">{formatCurrency(item.lineTotal)}</span>
                              </li>
                            ))}
                          </ul>
                          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-2 text-[0.8125rem]">
                            <span className="font-medium">Invoice total</span>
                            <span className="font-mono font-semibold">{formatCurrency(e.total)}</span>
                          </div>
                          {e.transportCost ? (
                            <div className="flex flex-wrap items-baseline justify-between gap-2 text-[0.8125rem]">
                              <span className="text-muted-foreground">Transport cost <span className="text-2xs">(separate — not in the total)</span></span>
                              <span className="font-mono">{transportText(e)}</span>
                            </div>
                          ) : null}
                          {e.notes && <p className="mt-2 text-2xs text-muted-foreground">{e.notes}</p>}
                          {e.stockOverrideReason && (
                            <p className="mt-2 text-2xs text-destructive">
                              Saved past the available stock (override{e.stockOverrideAt ? `, ${formatDate(e.stockOverrideAt.slice(0, 10))}` : ''}): {e.stockOverrideReason}
                            </p>
                          )}
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title="Customer dues" description="What each customer owes across all invoices and payments" noPadding>
        {outstanding.length === 0 ? (
          <p className="p-4 text-[0.8125rem] text-muted-foreground">No customer owes anything.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead numeric>Due</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {outstanding.map(([customerId, due]) => (
                <TableRow key={customerId}>
                  <TableCell className="font-medium">{customerName(customerId)}</TableCell>
                  <TableCell numeric className="font-semibold text-destructive">{formatCurrency(due)}</TableCell>
                  <TableCell numeric>
                    {canCreate && (
                      <Button size="sm" variant="outline" onClick={() => setPayment({ customerId, amount: String(Math.round(due * 100) / 100), date: todayISO(), accountId: data.accounts[0]?.id ?? '' })}>
                        <HandCoins />
                        Receive payment
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <ConfirmDialog
        open={payment !== null}
        onOpenChange={(open) => !open && setPayment(null)}
        variant="success"
        title={payment ? `Receive payment from ${customerName(payment.customerId)}` : ''}
        description="Reduces the customer's due and records a Cash In in the Bhuiyan Traders ledger."
        confirmLabel="Record payment"
        confirmDisabled={!payment || !(Number(payment.amount) > 0) || !payment.accountId}
        onConfirm={async () => {
          if (!payment) return
          await save(
            () => tradersService.recordPayment(payment.customerId, { date: payment.date, amount: Number(payment.amount), accountId: payment.accountId }),
            'Payment recorded',
          )
        }}
      >
        {payment && (
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field label="Date" htmlFor="pay-date">
              <DatePicker id="pay-date" value={payment.date} max={todayISO()} onChange={(date) => setPayment({ ...payment, date })} />
            </Field>
            <Field label="Amount" htmlFor="pay-amount">
              <Input id="pay-amount" type="number" inputMode="decimal" min={0} step="any" value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })} />
            </Field>
            <Field label="Into account" htmlFor="pay-account">
              <Select value={payment.accountId} onValueChange={(accountId) => setPayment({ ...payment, accountId })}>
                <SelectTrigger id="pay-account"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {data.accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          </div>
        )}
      </ConfirmDialog>

      <StockShortageDialog
        open={shortage !== null}
        shortages={shortage?.info.shortages ?? []}
        canOverride={Boolean(shortage?.info.canOverride && canOverride)}
        onClose={() => {
          shortage?.settle(false)
          setShortage(null)
        }}
        onOverride={async (reason) => {
          if (!shortage) return
          const saved = await shortage.override(reason)
          shortage.settle(saved)
          setShortage(null)
        }}
      />

      <ReasonDialog
        open={cancelling !== null}
        onOpenChange={(open) => !open && setCancelling(null)}
        title={cancelling ? `Cancel invoice ${cancelling.invoiceNo}?` : ''}
        description="The invoice is removed from the customer's due, and any amount paid at sale is removed from the Cash & Bank Ledger. Everything stays in the audit history, and the invoice number is never reused."
        confirmLabel="Cancel invoice"
        onConfirm={async (reason) => {
          if (!cancelling) return
          await save(() => tradersService.removeExport(cancelling.id, reason), `Invoice ${cancelling.invoiceNo} cancelled`)
          setCancelling(null)
        }}
      />
    </div>
  )
}
