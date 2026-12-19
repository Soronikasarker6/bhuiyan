import { useMemo, useState } from 'react'
import { Coins, Pencil, Scale, Search, Ship, Trash2 } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { StatCard, StatGrid } from '@/components/StatCard'
import { EmptyState } from '@/components/EmptyState'
import { PageSkeleton } from '@/components/PageSkeleton'
import { ExportMenu } from '@/components/ExportMenu'
import { ReasonDialog } from '@/components/ReasonDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ImportForm, LEGACY_LABEL } from '@/features/traders/ImportForm'
import { QuantityText } from '@/features/traders/TonFeetFields'
import { useTradersData } from '@/features/traders/TradersData'
import { usePrint, printPayloadToCsv } from '@/features/reports/PrintSheet'
import { usePageHeader } from '@/hooks/usePageHeader'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { tradersService } from '@/services/api/tradersService'
import type { TraderImport } from '@/types'
import { downloadTextFile } from '@/utils/download'
import { formatCurrency, formatDate, todayISO } from '@/utils/format'
import { importReport, importTotals, inRange, qty } from '@/utils/tradersReports'
import { UNIT_LABEL } from '@/utils/tonFeet'

/** /bhuiyantraders/import — Bhuiyan Traders' boat loads. */
export default function TradersImportPage() {
  const { data, loading, save } = useTradersData()
  const { print } = usePrint()
  const canCreate = usePermission(PERMISSIONS.TRADERS_IMPORT_CREATE)
  const canEdit = usePermission(PERMISSIONS.TRADERS_IMPORT_EDIT)
  const canDelete = usePermission(PERMISSIONS.TRADERS_IMPORT_DELETE)

  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<TraderImport | null>(null)
  const [cancelling, setCancelling] = useState<TraderImport | null>(null)

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    // Boat name or import reference (IMP-2026-001), combined with the date range.
    return data.imports.filter((i) => inRange(i.date, from || undefined, to || undefined) && (!needle || [i.boatName, i.referenceNo, i.nvNo, i.truckNo].some((v) => (v ?? '').toLowerCase().includes(needle))))
  }, [data.imports, from, to, search])
  const totals = useMemo(() => importTotals(filtered), [filtered])
  const accountName = (id: string | null) => data.accounts.find((a) => a.id === id)?.name ?? '—'

  const rangeLabel = from || to ? `${from ? formatDate(from) : '…'} – ${to ? formatDate(to) : '…'}` : 'All dates'
  const report = () =>
    importReport(filtered, {
      rangeLabel: search ? `${rangeLabel} · “${search}”` : rangeLabel,
      brand: data.profile,
      footnote: data.settings.pdfFooterNote,
    })

  usePageHeader({
    title: 'Import',
    description: 'Boat loads, billed in TON or Feet.',
  })

  if (loading) return <PageSkeleton />

  return (
    <div className="space-y-4">
      <StatGrid columns={4}>
        <StatCard label="Imports" icon={Ship} accent="primary" value={<span className="text-2xl font-bold">{totals.count}</span>} footer={<span className="text-2xs text-muted-foreground">{rangeLabel}</span>} />
        <StatCard label="Billed in TON" icon={Scale} value={<span className="font-mono text-2xl font-bold">{qty(totals.billedTon)}</span>} footer={<span className="text-2xs text-muted-foreground">TON-priced imports only</span>} />
        <StatCard label="Billed in Feet" icon={Scale} value={<span className="font-mono text-2xl font-bold">{qty(totals.billedFeet)}</span>} footer={<span className="text-2xs text-muted-foreground">Feet-priced imports only</span>} />
        <StatCard label="Import value" icon={Coins} accent="brass" value={<span className="font-mono text-2xl font-bold">{formatCurrency(totals.value)}</span>} footer={<span className="text-2xs text-muted-foreground">Paid now {formatCurrency(totals.paid)}</span>} />
      </StatGrid>

      {(canCreate || (editing && canEdit)) && (
        <ImportForm
          open
          editing={editing}
          accounts={data.accounts}
          products={data.products}
          rawMaterials={data.rawMaterials}
          feetPerTon={data.settings.feetPerTon}
          defaultUnit={data.settings.defaultUnit}
          onCancelEdit={() => { setEditing(null) }}
          onSubmit={async (input) => {
            const ok = editing
              ? await save(() => tradersService.updateImport(editing.id, input), 'Import corrected')
              : await save(() => tradersService.createImport(input), 'Import recorded')
            if (ok) { setEditing(null) }
            return ok
          }}
        />
      )}

      <Section title="Import history" actions={<div className="flex flex-wrap items-center gap-2">
        <ExportMenu
          variant="default"
          disabled={filtered.length === 0}
          onPdf={() => print(report())}
          onCsv={() => downloadTextFile(`bhuiyan-traders-imports-${todayISO()}.csv`, printPayloadToCsv(report()), 'text/csv;charset=utf-8;')}
        /></div>} description={`${filtered.length} of ${data.imports.length} imports`} noPadding>
        <div className="flex flex-col gap-2 border-b border-border bg-secondary/30 p-3 sm:flex-row">
          <div className="relative sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Boat, reference, NV or truck no." className="pl-8" aria-label="Search boat name, reference, NV No. or Truck No." />
          </div>
          <div className="sm:w-72">
            <DateRangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} aria-label="Date range" />
          </div>
          {(from || to || search) && (
            <Button variant="ghost" size="sm" onClick={() => { setFrom(''); setTo(''); setSearch('') }}>
              Clear filters
            </Button>
          )}
        </div>

        {filtered.length === 0 ? (
          <EmptyState icon={Ship} size="sm" title={data.imports.length ? 'No imports match these filters' : 'No imports yet'} description={data.imports.length ? 'Widen the date range or clear the search.' : 'Record the first boat load above.'} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ref.</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Boat</TableHead>
                <TableHead>Stock item</TableHead>
                <TableHead>NV No.</TableHead>
                <TableHead>Truck No.</TableHead>
                <TableHead>Quantity</TableHead>
                <TableHead numeric>Price</TableHead>
                <TableHead numeric>Total</TableHead>
                <TableHead numeric>Paid now</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((i) => (
                <TableRow key={i.id} data-state={editing?.id === i.id ? 'selected' : undefined}>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{i.referenceNo ?? '—'}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(i.date)}</TableCell>
                  <TableCell className="font-medium">{i.boatName}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {i.rawMaterialId ? (
                      data.rawMaterials.find((r) => r.id === i.rawMaterialId)?.name ?? 'Raw material'
                    ) : (
                      <span className="flex flex-col">
                        <span>{data.products.find((p) => p.id === i.productId)?.name ?? <span className="text-muted-foreground">No product</span>}</span>
                        <span className="text-2xs text-brass-700">{LEGACY_LABEL}</span>
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{i.nvNo || <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{i.truckNo || <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell>
                    <QuantityText unit={i.unit} ton={i.ton} feet={i.feet} tonEstimated={i.tonEstimated} feetEstimated={i.feetEstimated} />
                  </TableCell>
                  <TableCell numeric className="text-muted-foreground">
                    {formatCurrency(i.unit === 'ton' ? i.pricePerTon : i.pricePerFeet)}/{UNIT_LABEL[i.unit]}
                  </TableCell>
                  <TableCell numeric className="font-semibold">{formatCurrency(i.total)}</TableCell>
                  <TableCell numeric>
                    {i.paidAmount > 0 ? (
                      <span title={`From ${accountName(i.paidAccountId)}`}>{formatCurrency(i.paidAmount)}</span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell numeric>
                    <div className="flex justify-end gap-1">
                      {canEdit && (
                        <Button size="icon-sm" variant="ghost" aria-label={`Edit import ${i.boatName}`} onClick={() => { setEditing(i) }}>
                          <Pencil />
                        </Button>
                      )}
                      {canDelete && (
                        <Button size="icon-sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Cancel import ${i.boatName}`} onClick={() => setCancelling(i)}>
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

      <ReasonDialog
        open={cancelling !== null}
        onOpenChange={(open) => !open && setCancelling(null)}
        title={cancelling ? `Cancel import from ${cancelling.boatName}?` : ''}
        description={
          cancelling?.paidAmount
            ? `It leaves the import list, and its ${formatCurrency(cancelling.paidAmount)} payment is removed from the Cash & Bank Ledger. Both stay in the audit history.`
            : 'It leaves the import list but stays in the audit history.'
        }
        confirmLabel="Cancel import"
        onConfirm={async (reason) => {
          if (!cancelling) return
          await save(() => tradersService.removeImport(cancelling.id, reason), 'Import cancelled')
          setCancelling(null)
        }}
      />
    </div>
  )
}
