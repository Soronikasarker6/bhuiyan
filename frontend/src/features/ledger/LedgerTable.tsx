import { useMemo, useState } from 'react'
import { ArrowRightLeft, Link2, Pencil, Receipt, Search, Trash2, X } from 'lucide-react'
import type { Account, Category, Customer, LedgerRow, Transaction } from '@/types'
import { Section } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { Badge } from '@/components/ui/misc'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Money } from '@/components/Money'
import { ReasonDialog } from '@/components/ReasonDialog'
import { EditTransactionDialog } from '@/features/ledger/EditTransactionDialog'
import type { TransactionUpdateInput, TransferUpdateInput } from '@/hooks/useAppData'
import {
  buildLedgerRows,
  idsToRemoveWith,
  ledgerRowEditKind,
  summariseRows,
  type LedgerFilters,
} from '@/utils/ledger'
import { customerNameOf } from '@/utils/customerLedger'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { formatCurrency, formatDate } from '@/utils/format'
import { cn } from '@/utils/cn'
import { DEFAULT_TABLE_PAGE_SIZE as PAGE_SIZE } from '@/constants/table'

/**
 * The register.
 *
 * A running balance per account, filters that stack, and pagination once the
 * list outgrows a screen. Transfer legs are marked with a link icon so it is
 * obvious that two rows are one event — and removing either removes both,
 * which the confirmation says in as many words.
 *
 * Removing an entry is a *void*: it leaves this register, but the original
 * figures survive in the Audit History along with who removed them and why —
 * which is what the reason box on the confirmation is for. None of that
 * history is shown here; the register stays a clean list of what is currently
 * true (§15).
 */
export function LedgerTable({
  transactions,
  accounts,
  categories,
  customers = [],
  onDelete,
  onEdit,
  onEditPayment,
  toolbar,
  filters,
  onFiltersChange,
  className,
}: {
  transactions: Transaction[]
  accounts: Account[]
  categories: Category[]
  /** Only needed to name the customer on a payment row — optional everywhere else. */
  customers?: Customer[]
  onDelete: (ids: string[], reason?: string) => void | Promise<unknown>
  /** Omitted where editing isn't offered (the Reports preview, say) — the pencil then never appears. */
  onEdit?: (id: string, values: TransactionUpdateInput | TransferUpdateInput) => void | Promise<unknown>
  /**
   * A customer payment's cash row, handed back so the page can open the
   * payment editor — the one that moves the customer ledger and this
   * register together. Without it those rows show no pencil.
   */
  onEditPayment?: (row: LedgerRow) => void
  toolbar?: React.ReactNode
  className?: string
  /**
   * Controlled, not owned here — `LedgerPage` needs the exact same filters
   * this table is rendering with in order to build a Print/Export PDF that
   * matches what's on screen (see §6/§7 of the brief: the PDF must contain
   * only the currently filtered records, never the full register).
   */
  filters: LedgerFilters
  onFiltersChange: (next: LedgerFilters) => void
}) {
  const canDelete = usePermission(PERMISSIONS.LEDGER_DELETE)
  const canEdit = usePermission(PERMISSIONS.LEDGER_EDIT)
  const canEditPayment = usePermission(PERMISSIONS.CASH_IN_EDIT)
  const [page, setPage] = useState(1)
  const [pending, setPending] = useState<LedgerRow | null>(null)
  const [editing, setEditing] = useState<LedgerRow | null>(null)

  const rows = useMemo(
    () => buildLedgerRows(transactions, accounts, filters),
    [transactions, accounts, filters],
  )

  const totals = useMemo(() => summariseRows(rows), [rows])

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const visible = rows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const setFilter = <K extends keyof LedgerFilters>(key: K, value: LedgerFilters[K]) => {
    onFiltersChange({ ...filters, [key]: value })
    setPage(1)
  }

  const clear = () => {
    onFiltersChange({})
    setPage(1)
  }

  const active = Object.values(filters).some(Boolean)

  // How many rows a deletion will actually take — a transfer takes two.
  const linkedCount = pending ? idsToRemoveWith(transactions, pending.id).length : 0

  if (transactions.length === 0) {
    return (
      <Section title="Register" noPadding className={className}>
        <EmptyState
          icon={Receipt}
          title="No transactions yet"
          description="Record a receipt, a payment or a transfer and it will appear here with a running balance for its account."
        />
      </Section>
    )
  }

  return (
    <Section
      title="Register"
      description={`${rows.length} of ${transactions.length} entries`}
      actions={toolbar}
      noPadding
      className={className}
    >
      {/* ------------------------------------------------ filters */}
      <div className="border-b border-border bg-secondary/30 p-3">
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-7">
          <div className="relative xl:col-span-2">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={filters.search ?? ''}
              onChange={(event) => setFilter('search', event.target.value)}
              placeholder="Search details, category or account"
              className="pl-8"
              aria-label="Search the register"
            />
          </div>

          <Select
            value={filters.accountId || 'all'}
            onValueChange={(v) => setFilter('accountId', v === 'all' ? '' : v)}
          >
            <SelectTrigger aria-label="Filter by account">
              <SelectValue placeholder="All accounts" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All accounts</SelectItem>
              {accounts.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  {account.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={filters.direction || 'all'}
            onValueChange={(v) => setFilter('direction', v === 'all' ? '' : (v as 'in' | 'out'))}
          >
            <SelectTrigger aria-label="Filter by direction">
              <SelectValue placeholder="In and out" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">In and out</SelectItem>
              <SelectItem value="in">Cash in only</SelectItem>
              <SelectItem value="out">Cash out only</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={filters.category || 'all'}
            onValueChange={(v) => setFilter('category', v === 'all' ? '' : v)}
          >
            <SelectTrigger aria-label="Filter by category">
              <SelectValue placeholder="All categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {[...new Set(categories.map((c) => c.name))].sort().map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="sm:col-span-2 xl:col-span-2">
            <DateRangePicker
              from={filters.from ?? ''}
              to={filters.to ?? ''}
              onChange={(from, to) => {
                onFiltersChange({ ...filters, from, to })
                setPage(1)
              }}
              aria-label="Date range"
              className="text-xs"
            />
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          <span className="text-2xs text-muted-foreground">
            In{' '}
            <span className="font-mono tabular font-semibold text-success-700">
              {formatCurrency(totals.totalIn)}
            </span>
          </span>
          <span className="text-2xs text-muted-foreground">
            Out{' '}
            <span className="font-mono tabular font-semibold text-primary-700">
              {formatCurrency(totals.totalOut)}
            </span>
          </span>
          <span className="text-2xs text-muted-foreground">
            Net{' '}
            <span
              className={cn(
                'font-mono tabular font-semibold',
                totals.net < 0 ? 'text-primary-700' : 'text-success-700',
              )}
            >
              {formatCurrency(totals.net)}
            </span>
          </span>

          {active && (
            <Button variant="ghost" size="sm" onClick={clear} className="ml-auto h-6 px-2 text-2xs">
              <X className="h-3 w-3" />
              Clear filters
            </Button>
          )}
        </div>
      </div>

      {/* ------------------------------------------------ rows */}
      {visible.length === 0 ? (
        <EmptyState
          icon={Search}
          size="sm"
          title="Nothing matches these filters"
          description="Try widening the date range or clearing the account filter."
          action={
            <Button variant="outline" size="sm" onClick={clear}>
              Clear filters
            </Button>
          }
        />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Details</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Category</TableHead>
                <TableHead numeric>In</TableHead>
                <TableHead numeric>Out</TableHead>
                <TableHead numeric>Balance</TableHead>
                <TableHead className="w-20" aria-label="Actions" />
              </TableRow>
            </TableHeader>

            <TableBody>
              {visible.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {formatDate(row.date)}
                  </TableCell>

                  <TableCell className="max-w-[16rem]">
                    <span className="flex items-center gap-1.5">
                      {row.transferId && (
                        <Link2
                          className="h-3 w-3 shrink-0 text-brass-600"
                          aria-label="Part of a transfer"
                        />
                      )}
                      <span className="truncate">{row.details || '—'}</span>
                    </span>
                  </TableCell>

                  <TableCell className="whitespace-nowrap font-medium">{row.accountName}</TableCell>

                  <TableCell>
                    <Badge variant={row.transferId ? 'brass' : 'outline'} className="font-normal">
                      {row.transferId && <ArrowRightLeft className="h-2.5 w-2.5" aria-hidden />}
                      {row.category}
                    </Badge>
                    {/* Which customer a receipt came from — the one thing the
                        category alone can't say about a customer payment. */}
                    {row.customerId && (
                      <span className="mt-0.5 block truncate text-2xs text-muted-foreground">
                        {customerNameOf(customers, row.customerId)}
                      </span>
                    )}
                  </TableCell>

                  <TableCell numeric>
                    {row.direction === 'in' ? (
                      <Money value={row.amount} size="sm" weight="medium" tone="positive" />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>

                  <TableCell numeric>
                    {row.direction === 'out' ? (
                      <Money value={row.amount} size="sm" weight="medium" tone="negative" className="text-destructive" />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>

                  <TableCell numeric>
                    <Money
                      value={row.balance}
                      size="sm"
                      weight="semibold"
                      tone={row.balance < 0 ? 'negative' : 'neutral'}
                    />
                  </TableCell>

                  <TableCell>
                    <span className="flex items-center justify-end gap-0.5">
                      {/* A customer payment is one half of a larger event, so
                          it is not edited as a plain cash row — that would
                          move this register without moving the customer's
                          ledger with it. It gets the payment editor instead,
                          which updates both. A "paid at sale" row has no edit
                          path at all: it belongs to its invoice.

                          Permission follows the event, not the screen: editing
                          a payment needs CASH_IN_EDIT, editing a plain cash
                          entry needs LEDGER_EDIT. */}
                      {ledgerRowEditKind(row) === 'payment' && canEditPayment && onEditPayment && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-foreground"
                          onClick={() => onEditPayment(row)}
                          aria-label={`Edit the customer payment from ${formatDate(row.date)}`}
                        >
                          <Pencil />
                        </Button>
                      )}
                      {ledgerRowEditKind(row) === 'entry' && canEdit && onEdit && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-foreground"
                          onClick={() => setEditing(row)}
                          aria-label={`Edit the entry from ${formatDate(row.date)}`}
                        >
                          <Pencil />
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => setPending(row)}
                          aria-label={`Remove the entry from ${formatDate(row.date)}`}
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {pageCount > 1 && (
            <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2.5">
              <p className="text-2xs text-muted-foreground">
                Showing{' '}
                <span className="font-mono tabular">
                  {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, rows.length)}
                </span>{' '}
                of <span className="font-mono tabular">{rows.length}</span>
              </p>

              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={safePage === 1}
                  onClick={() => setPage(safePage - 1)}
                >
                  Previous
                </Button>
                <span className="px-2 font-mono tabular text-xs text-muted-foreground">
                  {safePage} / {pageCount}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={safePage === pageCount}
                  onClick={() => setPage(safePage + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <ReasonDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={linkedCount > 1 ? 'Remove this transfer?' : 'Remove this entry?'}
        description={
          linkedCount > 1
            ? 'This is one leg of a transfer. Both legs go together — removing only one would leave money that had left an account without arriving anywhere.'
            : pending?.customerId
              ? `This receipt is ${customerNameOf(customers, pending.customerId)}'s payment. Removing it takes the payment off their ledger too and puts the amount back on their due — keeping it here while the customer stayed credited would mean crediting money nothing records.`
              : 'The entry leaves this register and the account balance is recalculated. The original figures are kept in the audit history.'
        }
        confirmLabel={linkedCount > 1 ? 'Remove both legs' : 'Remove entry'}
        onConfirm={async (reason) => {
          if (pending) await onDelete(idsToRemoveWith(transactions, pending.id), reason)
          setPending(null)
        }}
      >
        {pending && (
          <dl className="rounded-lg border border-border bg-secondary/50 px-3 py-2.5 text-xs">
            {pending.reference && <SummaryRow label="Reference" value={pending.reference} />}
            <SummaryRow label="Date" value={formatDate(pending.date)} />
            <SummaryRow label="Account" value={pending.accountName} />
            <SummaryRow label="Category" value={pending.category} />
            {pending.customerId && (
              <SummaryRow label="Customer" value={customerNameOf(customers, pending.customerId)} />
            )}
            <SummaryRow
              label={pending.direction === 'in' ? 'Money in' : 'Money out'}
              value={formatCurrency(pending.amount)}
            />
            {pending.details && <SummaryRow label="Details" value={pending.details} />}
          </dl>
        )}
      </ReasonDialog>

      {onEdit && (
        <EditTransactionDialog
          row={editing}
          accounts={accounts}
          categories={categories}
          customers={customers}
          transactions={transactions}
          onOpenChange={(open) => !open && setEditing(null)}
          onSubmit={async (values) => {
            if (!editing) return
            await onEdit(editing.id, values)
            setEditing(null)
          }}
        />
      )}
    </Section>
  )
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-0.5">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="truncate text-right font-medium">{value}</dd>
    </div>
  )
}
