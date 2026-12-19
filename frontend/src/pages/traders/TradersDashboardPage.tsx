import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownLeft, ArrowUpRight, Coins, Landmark, Receipt, Ship, Users, Wallet } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { StatCard, StatGrid } from '@/components/StatCard'
import { PageSkeleton } from '@/components/PageSkeleton'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { QuantityText } from '@/features/traders/TonFeetFields'
import { StockOverview } from '@/features/traders/StockOverview'
import { useTradersData } from '@/features/traders/TradersData'
import { usePageHeader } from '@/hooks/usePageHeader'
import { formatCurrency, formatDate, monthKeyOf, todayISO } from '@/utils/format'
import { accountBalances, totalBalances } from '@/utils/ledger'
import { customerDues, exportTotals, importTotals, qty } from '@/utils/tradersReports'

/**
 * /bhuiyantraders — Bhuiyan Traders at a glance. Every figure comes from
 * Traders' own records (the /traders bootstrap); nothing of Bhuiyan
 * Industry's is loaded here. Stock is the backend's: Raw Material Stock and
 * Finished Goods Stock, shown as two separate sections.
 */
export default function TradersDashboardPage() {
  const { data, loading } = useTradersData()

  const month = monthKeyOf(todayISO())
  const allImports = useMemo(() => importTotals(data.imports), [data.imports])
  const allExports = useMemo(() => exportTotals(data.exports), [data.exports])
  const monthImports = useMemo(() => importTotals(data.imports.filter((i) => monthKeyOf(i.date) === month)), [data.imports, month])
  const monthExports = useMemo(() => exportTotals(data.exports.filter((e) => monthKeyOf(e.date) === month)), [data.exports, month])
  const balances = useMemo(() => totalBalances(accountBalances(data.accounts, data.transactions)), [data.accounts, data.transactions])
  const due = useMemo(() => [...customerDues(data.customers, data.customerTransactions).values()].filter((d) => d > 0).reduce((s, d) => s + d, 0), [data.customers, data.customerTransactions])

  const customerName = (id: string) => data.customers.find((c) => c.id === id)?.name ?? '—'
  const accountName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? '—'

  usePageHeader({
    title: `Dashboard`,
    description: 'Imports, sales, dues and balances.',
  })

  if (loading) return <PageSkeleton />

  const n = (v: number) => <span className="font-mono text-2xl font-bold">{formatCurrency(v)}</span>

  return (
    <div className="space-y-4">
      <StatGrid columns={4}>
        <StatCard label="Total import" icon={Ship} accent="primary" value={n(allImports.value)} footer={<span className="text-2xs text-muted-foreground">{allImports.count} boat loads · {qty(allImports.billedTon)} TON + {qty(allImports.billedFeet)} Feet billed</span>} />
        <StatCard label="Total export / sales" icon={Receipt} accent="brass" value={n(allExports.value)} footer={<span className="text-2xs text-muted-foreground">{allExports.count} invoices</span>} />
        <StatCard label="Cash in hand" icon={Wallet} accent="success" value={n(balances.cash)} />
        <StatCard label="Bank balance" icon={Landmark} value={n(balances.bank)} />
        <StatCard label="This month's import" icon={ArrowDownLeft} value={n(monthImports.value)} footer={<span className="text-2xs text-muted-foreground">{monthImports.count} boat loads</span>} />
        <StatCard label="This month's export" icon={ArrowUpRight} value={n(monthExports.value)} footer={<span className="text-2xs text-muted-foreground">{monthExports.count} invoices</span>} />
        <StatCard label="Customer dues" icon={Users} value={n(due)} footer={<span className="text-2xs text-muted-foreground">Owed to Bhuiyan Traders</span>} />
        <StatCard label="Cash + bank" icon={Coins} value={n(balances.combined)} />
      </StatGrid>

      <StockOverview stock={data.stock} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Recent imports" actions={<Button asChild size="sm" variant="secondary" className="border border-primary-700"><Link to="/bhuiyantraders/import">All imports</Link></Button>} noPadding>
          {data.imports.length === 0 ? (
            <p className="p-4 text-[0.8125rem] text-muted-foreground">No imports yet.</p>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Boat</TableHead><TableHead>Quantity</TableHead><TableHead numeric>Total</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.imports.slice(0, 5).map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(i.date)}</TableCell>
                    <TableCell className="font-medium">{i.boatName}</TableCell>
                    <TableCell><QuantityText unit={i.unit} ton={i.ton} feet={i.feet} tonEstimated={i.tonEstimated} feetEstimated={i.feetEstimated} /></TableCell>
                    <TableCell numeric className="font-semibold">{formatCurrency(i.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title="Recent exports" actions={<Button asChild size="sm" variant="secondary" className="border border-primary-700"><Link to="/bhuiyantraders/export">All invoices</Link></Button>} noPadding>
          {data.exports.length === 0 ? (
            <p className="p-4 text-[0.8125rem] text-muted-foreground">No exports yet.</p>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Invoice</TableHead><TableHead>Date</TableHead><TableHead>Customer</TableHead><TableHead numeric>Total</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.exports.slice(0, 5).map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="font-mono text-xs">{e.invoiceNo}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(e.date)}</TableCell>
                    <TableCell className="font-medium">{customerName(e.customerId)}</TableCell>
                    <TableCell numeric className="font-semibold">{formatCurrency(e.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>

      <Section title="Recent cash & bank entries" actions={<Button asChild size="sm" variant="secondary" className="border border-primary-700"><Link to="/bhuiyantraders/ledger">Open ledger</Link></Button>} noPadding>
        {data.transactions.length === 0 ? (
          <p className="p-4 text-[0.8125rem] text-muted-foreground">No entries yet.</p>
        ) : (
          <Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Details</TableHead><TableHead>Account</TableHead><TableHead>Category</TableHead><TableHead numeric>In</TableHead><TableHead numeric>Out</TableHead></TableRow></TableHeader>
            <TableBody>
              {data.transactions.slice(0, 6).map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(t.date)}</TableCell>
                  <TableCell className="max-w-[18rem] truncate">{t.details || '—'}</TableCell>
                  <TableCell>{accountName(t.accountId)}</TableCell>
                  <TableCell className="text-muted-foreground">{t.category}</TableCell>
                  <TableCell numeric className="text-success-700">{t.direction === 'in' ? formatCurrency(t.amount) : ''}</TableCell>
                  <TableCell numeric className="text-destructive">{t.direction === 'out' ? formatCurrency(t.amount) : ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </div>
  )
}
