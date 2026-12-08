import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Boxes, Factory, Lock, Package, Receipt, Pencil, Plus, Scale, Trash2, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Section } from '@/components/PageHeader'
import { StatCard, StatGrid } from '@/components/StatCard'
import { Num } from '@/components/Money'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { PageSkeleton } from '@/components/PageSkeleton'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ReverseDialog } from '@/components/ReverseDialog'
import { Badge } from '@/components/ui/misc'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ProductionEntryForm, type ProductionSubmit } from '@/features/production/ProductionEntryForm'
import { EditProductionDialog } from '@/features/production/EditProductionDialog'
import { MeshStockSummary } from '@/features/production/MeshStockSummary'
import { ProductionStockTable, type StockLedgerDisplayRow } from '@/features/production/ProductionStockTable'
import { useAppData } from '@/hooks/useAppData'
import { usePageHeader } from '@/hooks/usePageHeader'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import type { ProductionEntry } from '@/types'
import { activeProducts, activeMeshSizes, bagKgOf, meshSizeNameOf } from '@/utils/products'
import {
  buildStockLedger,
  editBagShortfall,
  meshStockSummary,
  productionRowsForProduct,
  todaysProductionBags,
  todaysSoldBags,
  totalProductionBags,
  totalStockBags,
  totalStockTon,
} from '@/utils/productionStock'
import { currentRawStockTon, cycleStatusForDate } from '@/utils/rawMaterial'
import { formatDate, formatNumber, todayISO } from '@/utils/format'
import { now, uid } from '@/utils/id'
import { rawMaterialSaleMovements } from '@/utils/sales'

/**
 * Production & Stock — how much of each limestone is bagged, mesh by mesh,
 * and how much is left.
 *
 * Deliberately separate from Raw Material Import (how much arrived) and from
 * Sales (who bought what) — this page only answers "what's in the yard right
 * now", and the only thing it reads from Sales is a read-only count of bags
 * sold, never an amount or a customer.
 */
export default function ProductionPage() {
  const { data, loading, update, reverseStockEntry } = useAppData()
  // Raw material sold straight from the yard — subtracted from raw stock beside production and wastage, never as either.
  const rawSales = useMemo(() => rawMaterialSaleMovements(data.sales, data.saleItems), [data.sales, data.saleItems])
  const canCreate = usePermission(PERMISSIONS.PRODUCTION_CREATE)
  const [newEntryOpen, setNewEntryOpen] = useState(false)
  const canEdit = usePermission(PERMISSIONS.PRODUCTION_EDIT)
  const canDelete = usePermission(PERMISSIONS.PRODUCTION_DELETE)

  // Z → A by name, so the order is the same on every install regardless of data.
  const products = useMemo(
    () => [...activeProducts(data.products)].sort((a, b) => b.name.localeCompare(a.name, undefined, { sensitivity: 'base' })),
    [data.products],
  )
  const meshSizes = useMemo(() => activeMeshSizes(data.meshSizes), [data.meshSizes])

  const [activeProductId, setActiveProductId] = useState(products[0]?.id ?? '')
  const selectedProductId = products.some((p) => p.id === activeProductId) ? activeProductId : products[0]?.id ?? ''
  const [pendingDelete, setPendingDelete] = useState<ProductionEntry | null>(null)
  const [pendingReverse, setPendingReverse] = useState<ProductionEntry | null>(null)
  const canReverse = usePermission(PERMISSIONS.PRODUCTION_REVERSE)
  const [editing, setEditing] = useState<ProductionEntry | null>(null)

  const today = todayISO()

  const meshStock = useMemo(
    () =>
      selectedProductId
        ? meshStockSummary(selectedProductId, data.meshSizes, data.productionEntries, data.saleItems, data.sales)
        : [],
    [selectedProductId, data.meshSizes, data.productionEntries, data.saleItems, data.sales],
  )

  const ledgerRows: StockLedgerDisplayRow[] = useMemo(() => {
    if (!selectedProductId) return []

    const rows: StockLedgerDisplayRow[] = []
    for (const mesh of meshSizes) {
      const { rows: meshRows } = buildStockLedger(selectedProductId, mesh.id, data.productionEntries, data.saleItems, data.sales)
      for (const row of meshRows) {
        rows.push({ ...row, meshName: mesh.name, bagKg: mesh.bagKg })
      }
    }
    return rows.sort((a, b) => (a.date === b.date ? a.meshName.localeCompare(b.meshName) : a.date < b.date ? 1 : -1))
  }, [selectedProductId, meshSizes, data.productionEntries, data.saleItems, data.sales])

  const todayBags = todaysProductionBags(data.productionEntries, today, selectedProductId)
  const totalBags = totalProductionBags(data.productionEntries, selectedProductId)
  const todaySold = todaysSoldBags(data.saleItems, data.sales, today, selectedProductId)
  const stockBags = totalStockBags(meshStock)
  const stockTon = totalStockTon(meshStock)

  const rawEntries = useMemo(
    () => (selectedProductId ? productionRowsForProduct(selectedProductId, data.productionEntries) : []),
    [selectedProductId, data.productionEntries],
  )

  // §2/§10 — bagging is what consumes raw material, so a new entry is checked
  // against the very same Current Raw Stock the Raw Material page shows, never
  // a second, independently-tracked figure.
  const availableRawMaterialTon = useCallback(
    (productId: string) =>
      currentRawStockTon(
        productId,
        data.rawMaterialImports,
        data.wastageEntries,
        data.productionEntries,
        (meshId) => bagKgOf(data.meshSizes, meshId),
        undefined,
        rawSales,
      ),
    [data.rawMaterialImports, data.wastageEntries, data.productionEntries, data.meshSizes, rawSales],
  )

  const rawMaterialCycleClosed = useCallback(
    (productId: string, date: string) => cycleStatusForDate(productId, date, data.shipmentCycles) === 'closed',
    [data.shipmentCycles],
  )

  /** Mirrors InventoryService::assertConsumptionCorrectable() — the server refuses these regardless. */
  const lockReason = useCallback(
    (entry: ProductionEntry) => {
      if (entry.reversedOn) return 'Reversed — kept as history'
      if (rawMaterialCycleClosed(entry.productId, entry.date)) return 'In a closed shipment cycle — an Admin can reverse it'
      return undefined
    },
    [rawMaterialCycleClosed],
  )

  const reverseEntry = useCallback(
    async (entry: ProductionEntry, input: { reason: string; date: string }) => {
      try {
        await reverseStockEntry('production', entry.id, input)
        toast.success('Production entry reversed', {
          description: `${formatNumber(entry.bags)} bags removed from stock; their raw tons returned.`,
        })
      } catch (error) {
        toast.error('Could not reverse the entry', { description: error instanceof Error ? error.message : undefined })
      }
    },
    [reverseStockEntry],
  )

  const addEntry = useCallback(
    async (values: ProductionSubmit) => {
      const entry: ProductionEntry = {
        id: uid(),
        date: values.date,
        productId: values.productId,
        meshId: values.meshId,
        bags: values.bags,
        notes: values.notes?.trim() || undefined,
        createdAt: now(),
      }

      const ok = await update('productionEntries', [entry, ...data.productionEntries])
      if (ok) toast.success('Production recorded', { description: `${formatNumber(values.bags)} bags` })
      return ok
    },
    [data.productionEntries, update],
  )

  // While editing, the entry's own tonnage counts as available — it is being
  // replaced, not added on top.
  const editAvailableTon = useCallback(
    (productId: string) =>
      currentRawStockTon(
        productId,
        data.rawMaterialImports,
        data.wastageEntries,
        data.productionEntries.filter((e) => e.id !== editing?.id),
        (meshId) => bagKgOf(data.meshSizes, meshId),
        undefined,
        rawSales,
      ),
    [data.rawMaterialImports, data.wastageEntries, data.productionEntries, data.meshSizes, editing, rawSales],
  )

  const editShortfall = useCallback(
    (values: ProductionSubmit) =>
      editing ? editBagShortfall(editing, values, data.productionEntries, data.saleItems, data.sales) : 0,
    [editing, data.productionEntries, data.saleItems, data.sales],
  )

  const editEntry = useCallback(
    async (values: ProductionSubmit) => {
      if (!editing) return
      const next: ProductionEntry = { ...editing, ...values, notes: values.notes?.trim() || undefined }
      const ok = await update('productionEntries', data.productionEntries.map((e) => (e.id === editing.id ? next : e)))
      if (ok) {
        toast.success('Entry updated', { description: 'Stock has been recalculated.' })
        setEditing(null)
      }
    },
    [editing, data.productionEntries, update],
  )

  const deleteEntry = useCallback(
    async (id: string) => {
      const ok = await update('productionEntries', data.productionEntries.filter((entry) => entry.id !== id))
      if (ok) toast.success('Entry deleted', { description: 'Stock has been recalculated.' })
    },
    [data.productionEntries, update],
  )

  usePageHeader({
    title: 'Production & Stock',
    description: data.products.length > 0 && meshSizes.length > 0
      ? "Today's bagging, mesh by mesh, and what's left in the yard."
      : undefined,
  })

  if (loading) return <PageSkeleton />

  if (data.products.length === 0) {
    return (
      <div>
        <Section>
          <EmptyState
            icon={Package}
            size="lg"
            title="No products set up"
            description="Add your first stone type before recording production."
            action={
              <Button asChild>
                <Link to="/products">Add a product</Link>
              </Button>
            }
          />
        </Section>
      </div>
    )
  }

  if (meshSizes.length === 0) {
    return (
      <div>
        <Section>
          <EmptyState
            icon={Scale}
            size="lg"
            title="No mesh sizes set up"
            description="Add the mesh sizes your yard bags into before recording production."
            action={
              <Button asChild>
                <Link to="/products">Add a mesh size</Link>
              </Button>
            }
          />
        </Section>
      </div>
    )
  }

  return (
    <div>
      {/* A product picker, not real tabbed content — everything below is
          already keyed off `selectedProductId`, and there's exactly one
          panel, which just re-renders for whichever product is selected. */}
      <Tabs value={selectedProductId} onValueChange={setActiveProductId} className="mb-4">
        <TabsList className="flex-wrap">
          {products.map((product) => (
            <TabsTrigger key={product.id} value={product.id}>
              {product.name}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <StatGrid className="mb-4">
        <StatCard label="Today's production" icon={Factory} accent="primary" value={<Num value={todayBags} suffix="Bag" size="2xl" className="font-bold" />} />
        <StatCard label="Total production" icon={Boxes} accent="brass" value={<Num value={totalBags} suffix="Bag" size="2xl" className="font-bold" />} />
        <StatCard label="Today's sales" icon={Receipt} accent="success" value={<Num value={todaySold} suffix="Bag" size="2xl" className="font-bold" />} />
        <StatCard
          label="Current stock"
          icon={Scale}
          accent={stockBags <= 0 ? 'primary' : 'success'}
          value={<Num value={stockBags} suffix="Bag" size="2xl" className="font-bold" tone={stockBags <= 0 ? 'negative' : 'neutral'} />}
          footer={<span className="text-2xs text-muted-foreground">{formatNumber(stockTon)} Ton total</span>}
        />
      </StatGrid>

      <div className="mb-4">
        <MeshStockSummary rows={meshStock} />
      </div>

      {canCreate && (
          <ProductionEntryForm
            open={newEntryOpen}
            onOpenChange={setNewEntryOpen}
            products={products}
            meshSizes={meshSizes}
            availableTon={availableRawMaterialTon}
            cycleClosed={rawMaterialCycleClosed}
            onSubmit={addEntry}
          />
      )}

      <div className="mb-4">
        <Section
          title="Production entries"
          description={`${rawEntries.length} entries for this product`}
          noPadding
          actions={
            canCreate && (
              <Button size="sm" onClick={() => setNewEntryOpen(true)}>
                <Plus />
                New Production
              </Button>
            )
          }
        >
          {rawEntries.length === 0 ? (
            <EmptyState icon={Boxes} size="sm" title="No entries yet" description="Use New Production to record today's bagging." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Mesh</TableHead>
                  <TableHead numeric>Bags</TableHead>
                  <TableHead>Notes</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rawEntries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(entry.date)}</TableCell>
                    <TableCell className="font-medium">{meshSizeNameOf(data.meshSizes, entry.meshId)}</TableCell>
                    <TableCell numeric>{formatNumber(entry.bags)}</TableCell>
                    <TableCell className="max-w-[16rem] truncate text-muted-foreground">
                      {entry.reversedOn && (
                        <Badge variant="outline" className="mr-1.5" title={entry.reversalReason ?? undefined}>
                          Reversed {formatDate(entry.reversedOn)}
                        </Badge>
                      )}
                      {entry.notes || '—'}
                    </TableCell>
                    <TableCell numeric>
                      <div className="flex justify-end gap-1">
                        {canReverse && !entry.reversedOn && lockReason(entry) && (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => setPendingReverse(entry)}
                            aria-label="Reverse entry"
                            title="Reverse entry (Admin correction)"
                          >
                            <Undo2 />
                          </Button>
                        )}
                        {lockReason(entry) && (
                          <span className="grid h-6 w-6 place-items-center text-muted-foreground" title={lockReason(entry)} aria-label={lockReason(entry)}>
                            <Lock className="h-3.5 w-3.5" />
                          </span>
                        )}
                        {canEdit && !lockReason(entry) && (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="text-muted-foreground hover:text-foreground"
                            onClick={() => setEditing(entry)}
                            aria-label="Edit entry"
                          >
                            <Pencil />
                          </Button>
                        )}
                        {canDelete && !lockReason(entry) && (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => setPendingDelete(entry)}
                            aria-label="Delete entry"
                          >
                            <Trash2 />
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
      </div>

      <ProductionStockTable rows={ledgerRows} />

      <EditProductionDialog
        entry={editing}
        products={products}
        meshSizes={meshSizes}
        availableTon={editAvailableTon}
        cycleClosed={rawMaterialCycleClosed}
        soldShortfall={editShortfall}
        onOpenChange={(open) => !open && setEditing(null)}
        onSubmit={editEntry}
      />

      <ReverseDialog
        open={pendingReverse !== null}
        onOpenChange={(open) => !open && setPendingReverse(null)}
        title="Reverse this production entry?"
        description={
          <>
            The entry stays on record, marked Reversed. On the reversal date its{' '}
            {pendingReverse ? `${formatNumber(pendingReverse.bags)} bags` : ''} come out of bag stock and their raw tons return to stock in
            the open shipment cycle — the closed cycle keeps its figures. Refused if those bags have already been sold. This cannot be
            undone.
          </>
        }
        confirmLabel="Reverse entry"
        onReverse={async (input) => {
          if (pendingReverse) await reverseEntry(pendingReverse, input)
        }}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="Delete this production entry?"
        description="This removes it from the register and reduces available stock. This cannot be undone."
        confirmLabel="Delete entry"
        onConfirm={async () => {
          if (pendingDelete) await deleteEntry(pendingDelete.id)
        }}
      />
    </div>
  )
}
