import { useMemo, useState } from 'react'
import { Dialog } from '@ui5/webcomponents-react/Dialog'
import { Bar } from '@ui5/webcomponents-react/Bar'
import { BookOpen, FileSpreadsheet, FileText, Receipt, ReceiptText, Scale, Truck, Wallet } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { Field } from '@/components/Field'
import { Money } from '@/components/Money'
import { StatCard, StatGrid } from '@/components/StatCard'
import { Badge, type BadgeProps } from '@/components/ui/misc'
import { Button } from '@/components/ui/button'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useTradersData } from '@/features/traders/TradersData'
import { printPayloadToCsv, usePrint } from '@/features/reports/PrintSheet'
import type { Customer } from '@/types'
import { balanceStatusOf } from '@/utils/customerLedger'
import { downloadTextFile } from '@/utils/download'
import { formatDate, todayISO } from '@/utils/format'
import {
  balanceCheckTerms,
  balanceLabel,
  buildTradersLedger,
  filterTradersLedger,
  ledgerMoneyFormat,
  summarizeTradersLedger,
  TRADERS_LEDGER_KINDS,
  tradersLedgerStatement,
  type TradersLedgerKind,
} from '@/utils/tradersCustomerLedger'

const ALL = '__all__'

const KIND_BADGE: Record<TradersLedgerKind, BadgeProps['variant']> = {
  invoice: 'primary',
  transport: 'brass',
  paid_now: 'success',
  receipt: 'success',
  receipt_transport: 'brass',
  payment: 'success',
  opening: 'outline',
  adjustment: 'outline',
}

/** A signed balance read as Due or Advance, never with a minus sign. */
function BalanceAmount({ value, exact, size = 'sm', weight = 'semibold' }: { value: number; exact: boolean; size?: 'sm' | 'xl'; weight?: 'semibold' | 'bold' }) {
  const status = balanceStatusOf(value)
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <Money value={status === 'no_due' ? 0 : Math.abs(value)} exact={exact} size={size} weight={weight} tone={status === 'due' ? 'negative' : status === 'advance' ? 'positive' : 'neutral'} />
      {status !== 'no_due' && <span className={status === 'due' ? 'text-xs font-semibold text-destructive' : 'text-xs font-semibold text-success-700'}>{status === 'due' ? 'Due' : 'Advance'}</span>}
    </span>
  )
}

/**
 * One Bhuiyan Traders customer's detailed ledger, in a dialog over the
 * Customers page: every export invoice with its product lines, its
 * transportation cost, paid-now payments, money receipts and their transport
 * charges, the opening balance and other adjustments, each with the running
 * balance (positive = due, negative = advance).
 *
 * Read-only, and computed from the same live rows and the same formulas as
 * the backend's CustomerLedgerService (see utils/tradersCustomerLedger.ts).
 * Invoices are corrected on the Export page and receipts on the Money
 * Receipts page; cancelled ones are not on the ledger.
 */
export function CustomerLedgerDialog({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  return (
    <Dialog
      open={customer !== null}
      headerText={customer ? `${customer.name} — ledger` : ''}
      onClose={onClose}
      // `no-print`: when the statement is printed, the printed sheet is the page, not this dialog.
      className="no-print w-[calc(100vw-2rem)] max-w-6xl"
    >
      {/* Keyed by customer, so another customer's ledger opens with the filters cleared. */}
      {customer && <LedgerDetails key={customer.id} customer={customer} onClose={onClose} />}
    </Dialog>
  )
}

function LedgerDetails({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const { data } = useTradersData()
  const { print } = usePrint()

  const [kind, setKind] = useState<TradersLedgerKind | typeof ALL>(ALL)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const ledger = useMemo(
    () =>
      buildTradersLedger(customer.id, {
        transactions: data.customerTransactions,
        exports: data.exports,
        moneyReceipts: data.moneyReceipts,
        accounts: data.accounts,
        products: data.products,
      }),
    [customer.id, data.customerTransactions, data.exports, data.moneyReceipts, data.accounts, data.products],
  )
  const { exact, money } = useMemo(() => ledgerMoneyFormat(ledger), [ledger])
  // The account summary follows the dates only, never the type filter: its figures have to add up to the balance.
  const summary = useMemo(() => summarizeTradersLedger(ledger, from || undefined, to || undefined), [ledger, from, to])
  const rows = useMemo(
    () => filterTradersLedger(ledger, { kind: kind === ALL ? undefined : kind, from: from || undefined, to: to || undefined }),
    [ledger, kind, from, to],
  )

  const current = ledger.length > 0 ? ledger[ledger.length - 1]!.balance : 0
  const kindLabel = kind === ALL ? undefined : TRADERS_LEDGER_KINDS.find((k) => k.kind === kind)?.filterLabel

  const statement = () =>
    tradersLedgerStatement({ customer, rows, summary, from: from || undefined, to: to || undefined, kindLabel, money, exact, brand: data.profile, footnote: data.settings.pdfFooterNote })

  const exportCsv = () => {
    const payload = statement()
    const csv = printPayloadToCsv({ ...payload, meta: [{ label: 'Customer', value: customer.name }, ...(payload.meta ?? [])] })
    const name = customer.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'customer'
    downloadTextFile(`bhuiyan-traders-ledger-${name}-${todayISO()}.csv`, csv, 'text/csv;charset=utf-8;')
  }

  const paymentsNote = [
    summary.paidNow >= 0.005 ? `Paid now ${money(summary.paidNow)}` : null,
    summary.receipts >= 0.005 ? `Receipts ${money(summary.receipts)}` : null,
    summary.otherPayments >= 0.005 ? `Other ${money(summary.otherPayments)}` : null,
  ].filter(Boolean).join(' · ')
  const otherNote = [
    summary.receiptTransport >= 0.005 ? `Receipt transport ${money(summary.receiptTransport)}` : null,
    summary.otherCharges - summary.receiptTransport >= 0.005 ? `Other ${money(summary.otherCharges - summary.receiptTransport)}` : null,
  ].filter(Boolean).join(' · ')
  const closingStatus = balanceStatusOf(summary.closing)
  const terms = balanceCheckTerms(summary, from || undefined)
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0)
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0)
  const invoices = (n: number) => `${n} ${n === 1 ? 'invoice' : 'invoices'}`

  return (
    <>
      <div className="space-y-3 py-1">
        <StatGrid columns={5}>
          <StatCard
            label="Total sales"
            icon={Receipt}
            accent="primary"
            value={<Money value={summary.sales} size="xl" weight="bold" exact={exact} />}
            footer={<span className="text-2xs text-muted-foreground">{invoices(summary.invoiceCount)} · products only</span>}
          />
          <StatCard
            label="Transportation cost"
            icon={Truck}
            accent="brass"
            value={<Money value={summary.transport} size="xl" weight="bold" exact={exact} />}
            footer={<span className="text-2xs text-muted-foreground">{summary.transportCount > 0 ? `On ${invoices(summary.transportCount)} · not in sales` : 'None charged'}</span>}
          />
          <StatCard
            label="Total payments"
            icon={Wallet}
            accent="success"
            value={<Money value={summary.payments} size="xl" weight="bold" tone="positive" exact={exact} />}
            footer={<span className="text-2xs text-muted-foreground">{paymentsNote || 'No payments'}</span>}
          />
          <StatCard
            label="Other charges"
            icon={ReceiptText}
            value={<Money value={summary.otherCharges} size="xl" weight="bold" exact={exact} />}
            footer={<span className="text-2xs text-muted-foreground">{otherNote || 'None'}</span>}
          />
          <StatCard
            label={to ? `Balance on ${formatDate(to)}` : 'Current balance'}
            icon={Scale}
            accent={closingStatus === 'due' ? 'primary' : 'success'}
            value={<BalanceAmount value={summary.closing} exact={exact} size="xl" weight="bold" />}
            footer={
              <span className="text-2xs text-muted-foreground">
                {to && to < todayISO() ? `Today: ${balanceLabel(current, money)}` : closingStatus === 'due' ? 'The customer owes this' : closingStatus === 'advance' ? 'Paid in advance' : 'Nothing due'}
              </span>
            }
          />
        </StatGrid>

        <p className="rounded-lg border border-border bg-secondary/30 px-3 py-2 text-xs text-muted-foreground" data-testid="balance-check">
          <span className="font-medium text-foreground">Balance check: </span>
          {terms.map((t, i) => (
            <span key={t.label}>
              {i === 0 ? (t.sign < 0 ? '− ' : '') : t.sign < 0 ? ' − ' : ' + '}
              {t.label} <span className="font-mono">{money(t.amount)}</span>
            </span>
          ))}
          {' = '}
          <strong className="text-foreground">{balanceLabel(summary.closing, money)}</strong>
        </p>

        <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
          <Field label="Entry type" htmlFor="tcl-type">
            <Select value={kind} onValueChange={(v) => setKind(v as TradersLedgerKind | typeof ALL)}>
              <SelectTrigger id="tcl-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All entries</SelectItem>
                {TRADERS_LEDGER_KINDS.map((k) => (
                  <SelectItem key={k.kind} value={k.kind}>
                    {k.filterLabel}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Dates" htmlFor="tcl-dates">
            <DateRangePicker id="tcl-dates" from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} aria-label="Date range" />
          </Field>
        </div>

        {ledger.length === 0 ? (
          <EmptyState icon={BookOpen} size="sm" title="No entries yet" description="Export invoices, payments and money receipts for this customer will appear here." />
        ) : rows.length === 0 && !from ? (
          <EmptyState icon={BookOpen} size="sm" title="No entries match these filters" description="Change the type or the dates to see more." />
        ) : (
          <div className="rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Details</TableHead>
                  <TableHead numeric>Debit</TableHead>
                  <TableHead numeric>Credit</TableHead>
                  <TableHead numeric>Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {from && (
                  <TableRow className="bg-secondary/30">
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(from)}</TableCell>
                    <TableCell />
                    <TableCell />
                    <TableCell className="font-medium">Balance brought forward <span className="text-2xs text-muted-foreground">(before {formatDate(from)})</span></TableCell>
                    <TableCell />
                    <TableCell />
                    <TableCell numeric><BalanceAmount value={summary.broughtForward} exact={exact} /></TableCell>
                  </TableRow>
                )}
                {rows.map((r) => (
                  <TableRow key={r.id} className="align-top">
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(r.date)}</TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs">
                      {r.documentNo}
                      {r.ledgerReference && <span className="block text-2xs text-muted-foreground">{r.ledgerReference}</span>}
                    </TableCell>
                    <TableCell>
                      <Badge variant={KIND_BADGE[r.kind]} className="whitespace-nowrap">{r.typeLabel}</Badge>
                    </TableCell>
                    <TableCell className="min-w-[16rem]">
                      <span className="font-medium">{r.description}</span>
                      {r.details.map((d, i) => (
                        <span key={i} className="block text-2xs text-muted-foreground">{d}</span>
                      ))}
                    </TableCell>
                    <TableCell numeric>{r.debit ? <Money value={r.debit} size="sm" tone="negative" exact={exact} /> : ''}</TableCell>
                    <TableCell numeric>{r.credit ? <Money value={r.credit} size="sm" tone="positive" exact={exact} /> : ''}</TableCell>
                    <TableCell numeric><BalanceAmount value={r.balance} exact={exact} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={4} className="font-semibold">Total{kindLabel ? ` · ${kindLabel}` : ''}</TableCell>
                  <TableCell numeric><Money value={totalDebit} size="sm" weight="semibold" exact={exact} /></TableCell>
                  <TableCell numeric><Money value={totalCredit} size="sm" weight="semibold" exact={exact} /></TableCell>
                  {/* A type filter shows only some entries, so their total is not the balance. */}
                  <TableCell numeric>{kindLabel ? '' : <BalanceAmount value={summary.closing} exact={exact} />}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}

        <p className="text-2xs text-muted-foreground">
          Transportation cost is charged as its own entry and is not included in sales. Cancelled invoices and money receipts are not shown; they remain in the Audit History. Invoices are corrected on the Export page and receipts on the Money Receipts page.
        </p>
      </div>

      <Bar
        slot="footer"
        design="Footer"
        startContent={
          // On a phone the three buttons leave little room: drop the word "Balance:" there so the
          // amount keeps its Due / Advance tag instead of being cut off.
          <span className="whitespace-nowrap text-[0.8125rem]"><span className="hidden sm:inline">Balance: </span><strong>{balanceLabel(current, money)}</strong></span>
        }
        endContent={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={exportCsv}>
              <FileSpreadsheet />
              CSV
            </Button>
            <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={() => print(statement())}>
              <FileText />
              PDF
            </Button>
            <Button variant="ghost" onClick={onClose}>Close</Button>
          </div>
        }
      />
    </>
  )
}
