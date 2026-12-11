import type { ReactNode } from 'react'
import { useState } from 'react'
import { Factory, Lock, Pencil, Search, Trash2 } from 'lucide-react'
import type { ImportRow, ShipmentStatus } from '@/types'
import { Section } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/misc'
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { SortableHead } from '@/components/SortableHead'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { CREATED, useSortableSearch } from '@/hooks/useSortableSearch'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { formatCurrency, formatDate, formatNumber, formatTons } from '@/utils/format'
import { importTotals } from '@/utils/imports'
import { DEFAULT_TABLE_PAGE_SIZE as PAGE_SIZE } from '@/constants/table'

export function ImportTable({
  rows,
  cycleStatusOf,
  onDelete,
  headerActions,
  onEdit,
}: {
  rows: ImportRow[]
  /** The status of the shipment cycle this import belongs to — an import inside a closed cycle can't be edited/deleted. */
  cycleStatusOf: (shipmentId: string) => ShipmentStatus | undefined
  onDelete: (id: string) => void | Promise<void>
  onEdit: (row: ImportRow) => void
  /** Extra controls placed before the search field — the page's type filter and New button. */
  headerActions?: ReactNode
}) {
  const canDelete = usePermission(PERMISSIONS.RAW_MATERIAL_DELETE)
  const canEdit = usePermission(PERMISSIONS.RAW_MATERIAL_EDIT)
  const [page, setPage] = useState(0)
  const [pendingDelete, setPendingDelete] = useState<ImportRow | null>(null)

  const { search, setSearch, sortKey, direction, toggleSort, rows: sorted } = useSortableSearch({
    rows,
    searchText: (r) => `${r.productName} ${r.shipName ?? ''} ${r.truckNo ?? ''} ${r.serialNo ?? ''} ${r.notes ?? ''}`,
    sorters: {
      // Same-day entries fall back to entry order, so the latest one is on top.
      date: (a, b) =>
        a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
      product: (a, b) => a.productName.localeCompare(b.productName),
      truck: (a, b) => (a.truckNo ?? '').localeCompare(b.truckNo ?? ''),
      gross: (a, b) => a.grossWeightKg - b.grossWeightKg,
      tare: (a, b) => a.tareWeightKg - b.tareWeightKg,
      net: (a, b) => a.netWeightKg - b.netWeightKg,
    },
    defaultSortKey: CREATED,
  })

  const totals = importTotals(rows)
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  const pageRows = sorted.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE)

  return (
    <Section
      title="Raw material import register"
      description={`${rows.length} entries · net weight is always gross − tare`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
        {headerActions}
        <div className="relative w-full sm:w-auto">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(0)
            }}
            placeholder="Search product, ship, truck…"
            className="h-8 w-full pl-8 sm:w-52 text-xs"
          />
        </div>
        </div>
      }
      noPadding
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={Factory}
          size="sm"
          title="No imports recorded yet"
          description="Record today's gross and tare weight above to see it here."
        />
      ) : sorted.length === 0 ? (
        <EmptyState icon={Search} size="sm" title="No matches" description="Try a different search." />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead label="Date" sortKey="date" activeKey={sortKey} direction={direction} onSort={toggleSort} />
                <SortableHead label="Product" sortKey="product" activeKey={sortKey} direction={direction} onSort={toggleSort} />
                <TableHead>Ship</TableHead>
                <TableHead>Ser</TableHead>
                <SortableHead label="Truck No." sortKey="truck" activeKey={sortKey} direction={direction} onSort={toggleSort} />
                <SortableHead label="Gross (kg)" sortKey="gross" activeKey={sortKey} direction={direction} onSort={toggleSort} numeric />
                <SortableHead label="Tare (kg)" sortKey="tare" activeKey={sortKey} direction={direction} onSort={toggleSort} numeric />
                <SortableHead label="Net weight" sortKey="net" activeKey={sortKey} direction={direction} onSort={toggleSort} numeric />
                <TableHead numeric>Ton</TableHead>
                <TableHead numeric>Price/Ton</TableHead>
                <TableHead numeric>Value</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map((row) => {
                const status = cycleStatusOf(row.shipmentId)
                return (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(row.date)}</TableCell>
                  <TableCell className="font-medium">{row.productName}</TableCell>
                  <TableCell className="text-muted-foreground">{row.shipName || '—'}</TableCell>
                  <TableCell className="font-mono text-2xs text-muted-foreground">{row.serialNo || '—'}</TableCell>
                  <TableCell className="font-mono text-2xs text-muted-foreground">{row.truckNo || '—'}</TableCell>
                  <TableCell numeric>{formatNumber(row.grossWeightKg)}</TableCell>
                  <TableCell numeric>{formatNumber(row.tareWeightKg)}</TableCell>
                  <TableCell numeric className="font-semibold text-success-700">
                    {formatNumber(row.netWeightKg)} kg
                  </TableCell>
                  <TableCell numeric className="font-mono tabular text-muted-foreground">
                    {formatTons(row.netWeightTon)}
                  </TableCell>
                  <TableCell numeric className="font-mono tabular text-muted-foreground">
                    {row.pricePerTon ? formatCurrency(row.pricePerTon) : '—'}
                  </TableCell>
                  <TableCell numeric className="font-mono tabular text-muted-foreground">
                    {row.value ? formatCurrency(row.value) : '—'}
                  </TableCell>
                  <TableCell>
                    {status === 'closed' ? (
                      <Badge variant="success">
                        <Lock className="h-2.5 w-2.5" aria-hidden />
                        Closed
                      </Badge>
                    ) : (
                      <Badge variant="outline">Open</Badge>
                    )}
                  </TableCell>
                  <TableCell numeric>
                    <div className="flex justify-end gap-1">
                      {canEdit && (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="text-muted-foreground hover:text-foreground disabled:hover:text-muted-foreground"
                          onClick={() => onEdit(row)}
                          disabled={status === 'closed'}
                          aria-label={status === 'closed' ? 'Shipment closed — reopen it in Shipment History first' : 'Edit entry'}
                          title={status === 'closed' ? 'Shipment closed — reopen it in Shipment History first' : undefined}
                        >
                          <Pencil />
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive disabled:hover:text-muted-foreground"
                          onClick={() => setPendingDelete(row)}
                          disabled={status === 'closed'}
                          aria-label={status === 'closed' ? 'Shipment closed — reopen it in Shipment History first' : 'Delete entry'}
                          title={status === 'closed' ? 'Shipment closed — reopen it in Shipment History first' : undefined}
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
                )
              })}
            </TableBody>
            <TableFooter>
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={5} className="text-2xs font-semibold uppercase tracking-wider">
                  Grand total ({rows.length})
                </TableCell>
                <TableCell numeric className="font-mono tabular font-bold">
                  {formatNumber(totals.grossWeightKg)}
                </TableCell>
                <TableCell numeric className="font-mono tabular font-bold">
                  {formatNumber(totals.tareWeightKg)}
                </TableCell>
                <TableCell numeric className="font-mono tabular font-bold text-success-700">
                  {formatNumber(totals.netWeightKg)} kg
                </TableCell>
                <TableCell numeric className="font-mono tabular font-bold">
                  {formatTons(totals.netWeightTon)}
                </TableCell>
                <TableCell />
                <TableCell numeric className="font-mono tabular font-bold">
                  {formatCurrency(rows.reduce((s, r) => s + (r.value ?? 0), 0))}
                </TableCell>
                <TableCell />
                <TableCell />
              </TableRow>
            </TableFooter>
          </Table>

          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-2xs text-muted-foreground">
              <span>
                Page {page + 1} of {totalPages}
              </span>
              <div className="flex gap-1.5">
                <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={page >= totalPages - 1}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="Delete this import entry?"
        description="This removes it from the register. This cannot be undone."
        confirmLabel="Delete entry"
        onConfirm={async () => {
          if (pendingDelete) await onDelete(pendingDelete.id)
        }}
      />
    </Section>
  )
}
