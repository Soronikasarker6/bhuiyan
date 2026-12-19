import { useMemo, useState } from 'react'
import { BarChart3, Boxes, Receipt, Ship, Users, Wallet, type LucideIcon } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { PageSkeleton } from '@/components/PageSkeleton'
import { ExportMenu } from '@/components/ExportMenu'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/misc'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { useTradersData } from '@/features/traders/TradersData'
import { usePrint, printPayloadToCsv, type PrintPayload } from '@/features/reports/PrintSheet'
import { usePageHeader } from '@/hooks/usePageHeader'
import { downloadTextFile } from '@/utils/download'
import { firstDayOfMonth, formatCurrency, formatDate, todayISO } from '@/utils/format'
import { buildLedgerRows, summariseRows } from '@/utils/ledger'
import { customerWiseReport, customerWiseRows, exportReport, importReport, inRange, productWiseReport, productWiseRows } from '@/utils/tradersReports'

interface ReportCard {
  id: string
  name: string
  description: string
  icon: LucideIcon
  count: number
  build: () => PrintPayload
}

/**
 * /bhuiyantraders/reports — Bhuiyan Traders' reports, built only from
 * Traders' records, for the chosen date range, as PDF or CSV. Stock (raw
 * material and finished goods) is shown on the Dashboard.
 */
export default function TradersReportsPage() {
  const { data, loading } = useTradersData()
  const { print } = usePrint()
  const now = new Date()
  const [from, setFrom] = useState(firstDayOfMonth(now.getFullYear(), now.getMonth()))
  const [to, setTo] = useState(todayISO())

  const rangeLabel = from || to ? `${from ? formatDate(from) : 'Beginning'} – ${to ? formatDate(to) : 'Today'}` : 'All dates'
  const brand = data.profile
  const footnote = data.settings.pdfFooterNote
  const opts = { rangeLabel, brand, footnote }

  const imports = useMemo(() => data.imports.filter((i) => inRange(i.date, from || undefined, to || undefined)), [data.imports, from, to])
  const exports = useMemo(() => data.exports.filter((e) => inRange(e.date, from || undefined, to || undefined)), [data.exports, from, to])
  const ledgerRows = useMemo(() => buildLedgerRows(data.transactions, data.accounts, { from: from || undefined, to: to || undefined }), [data.transactions, data.accounts, from, to])

  const reports: ReportCard[] = [
    { id: 'import', name: 'Import Report', description: 'Every boat load in the range — billed quantity, price, total and amount paid.', icon: Ship, count: imports.length, build: () => importReport(imports, opts) },
    { id: 'export', name: 'Export / Sales Report', description: 'Every invoice line in the range — customer, product, billed quantity, rate and amount.', icon: Receipt, count: exports.length, build: () => exportReport(exports, data.customers, data.products, opts) },
    { id: 'product', name: 'Product-wise Sales', description: 'Quantity sold in TON and in Feet (never converted) and amount, per product.', icon: Boxes, count: productWiseRows(exports, data.products).length, build: () => productWiseReport(exports, data.products, opts) },
    { id: 'customer', name: 'Customer-wise Sales', description: 'Invoices, sales, amount paid at sale and current due, per customer.', icon: Users, count: customerWiseRows(exports, data.customers, data.customerTransactions).length, build: () => customerWiseReport(exports, data.customers, data.customerTransactions, opts) },
    {
      id: 'ledger',
      name: 'Cash & Bank Ledger',
      description: 'Every receipt, payment and transfer in the range, across Bhuiyan Traders’ accounts.',
      icon: Wallet,
      count: ledgerRows.length,
      build: () => {
        const sum = summariseRows(ledgerRows)
        return {
          title: 'Cash & Bank Ledger',
          subtitle: rangeLabel,
          brand,
          columns: [
            { key: 'date', label: 'Date' },
            { key: 'details', label: 'Details' },
            { key: 'account', label: 'Account' },
            { key: 'category', label: 'Category' },
            { key: 'in', label: 'In', align: 'right' },
            { key: 'out', label: 'Out', align: 'right' },
          ],
          rows: [...ledgerRows].reverse().map((r) => ({
            date: formatDate(r.date),
            details: r.details || '—',
            account: r.accountName,
            category: r.category,
            in: r.direction === 'in' ? formatCurrency(r.amount) : '',
            out: r.direction === 'out' ? formatCurrency(r.amount) : '',
          })),
          totals: { date: 'Total', in: formatCurrency(sum.totalIn), out: formatCurrency(sum.totalOut) },
          footnote: ['Transfers appear as two linked entries and do not change the combined total.', footnote].filter(Boolean).join(' '),
        }
      },
    },
  ]

  usePageHeader({ title: 'Reports', description: 'Reports for the chosen period — PDF or CSV.' })

  if (loading) return <PageSkeleton />

  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

  return (
    <div className="space-y-4">
      <Section title="Period" icon={BarChart3}>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="sm:w-80">
            <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} aria-label="Report period" />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="secondary" className="border border-primary-700" onClick={() => { setFrom(firstDayOfMonth(now.getFullYear(), now.getMonth())); setTo(todayISO()) }}>This month</Button>
            <Button size="sm" variant="secondary" className="border border-primary-700" onClick={() => { setFrom(`${now.getFullYear()}-01-01`); setTo(todayISO()) }}>This year</Button>
            <Button size="sm" variant="secondary" className="border border-primary-700" onClick={() => { setFrom(''); setTo('') }}>All time</Button>
          </div>
        </div>
      </Section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {reports.map((r) => (
          <div key={r.id} className="flex flex-col rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="flex items-start gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-700">
                <r.icon className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-[0.875rem] font-semibold leading-tight">{r.name}</h3>
                <p className="mt-1 text-2xs leading-relaxed text-muted-foreground">{r.description}</p>
              </div>
            </div>
            <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-3">
              <Badge variant={r.count > 0 ? 'outline' : 'destructive'}>{r.count > 0 ? `${r.count} rows` : 'No data'}</Badge>
              <ExportMenu
                className="border border-primary-700"
                disabled={r.count === 0}
                onPdf={() => print(r.build())}
                onCsv={() => downloadTextFile(`bhuiyan-traders-${slug(r.name)}-${todayISO()}.csv`, printPayloadToCsv(r.build()), 'text/csv;charset=utf-8;')}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
