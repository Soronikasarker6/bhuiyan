import { useMemo, useState } from 'react'
import { Boxes, Mountain, TriangleAlert } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import type { TraderFinishedStock, TraderFinishedStockUnit, TraderIncompleteCounts, TraderRawStock, TraderOpening, TraderStock } from '@/types'
import { cn } from '@/utils/cn'
import { formatDate } from '@/utils/format'

const qty = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 })
const NOT_RECORDED = 'Not yet recorded'
const UNITS = [
  { key: 'ton', label: 'TON' },
  { key: 'feet', label: 'Feet' },
] as const

type Filter = 'all' | 'alerts' | 'inStock'

const hasAlert = (p: TraderFinishedStock) => p.ton.current < 0 || p.feet.current < 0
const hasStock = (p: TraderFinishedStock) => p.ton.current > 0 || p.feet.current > 0

/**
 * Traders Dashboard stock — two separate sections, both calculated by the
 * backend (TradersStockService, delivered with the bootstrap):
 *
 *   Raw Material Stock    = Opening + Imported − Production consumption − Raw sales − Wastage
 *   Finished Goods Stock  = Opening + Production − Exported (+ legacy imports pending classification)
 *
 * TON and Feet are independent columns, never converted; only actual
 * quantities count. Workflows that do not exist yet (production, wastage,
 * raw sales) show "Not yet recorded" — nothing is invented for them.
 */
export function StockOverview({ stock }: { stock: TraderStock }) {
  return (
    <div className="space-y-4">
      <RawMaterialSection items={stock.rawMaterials} />
      <FinishedGoodsSection items={stock.finished} unassigned={stock.unassigned} />
    </div>
  )
}

function RawMaterialSection({ items }: { items: TraderRawStock[] }) {
  return (
    <Section
      title="Raw Material Stock"
      description="Opening + Imported − Production consumption − Raw material sales − Wastage. TON and Feet are counted separately, never converted."
      icon={Mountain}
    >
      {items.length === 0 ? (
        <p className="text-[0.8125rem] text-muted-foreground">No raw material is set up.</p>
      ) : (
        <div className="space-y-4">
          {items.map((r) => (
            <article key={r.rawMaterialId} aria-label={`${r.name} stock`} className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-card">
              <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold leading-tight">{r.name}</h3>
                <span className="text-2xs text-muted-foreground">{openingLabel(r.opening)}</span>
              </header>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[22rem] text-[0.8125rem]">
                  <thead>
                    <tr className="border-b border-border text-2xs uppercase tracking-wider text-muted-foreground">
                      <th className="py-1.5 text-left font-medium">Movement</th>
                      {UNITS.map((u) => (
                        <th key={u.key} className="py-1.5 text-right font-medium">{u.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <Row label="Opening stock" values={UNITS.map((u) => r[u.key].opening)} emptyText="Not counted" />
                    <Row label="+ Raw material imported" values={UNITS.map((u) => r[u.key].imported)} />
                    <Row label="− Production consumption" values={UNITS.map((u) => r[u.key].productionConsumption)} emptyText={NOT_RECORDED} />
                    <Row label="− Raw material sales" values={UNITS.map((u) => r[u.key].rawSales)} emptyText={NOT_RECORDED} />
                    <Row label="− Wastage" values={UNITS.map((u) => r[u.key].wastage)} emptyText={NOT_RECORDED} />
                    <tr className="border-t border-border font-semibold">
                      <td className="py-2">Current raw stock</td>
                      {UNITS.map((u) => (
                        <td key={u.key} className={cn('py-2 text-right font-mono text-base', r[u.key].current < 0 && 'text-destructive')} data-testid={`raw-current-${u.key}`}>
                          {qty(r[u.key].current)}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
              <Notes incomplete={r.incomplete} what="import" beforeOpening={r.beforeOpening ? `${r.beforeOpening} import${r.beforeOpening > 1 ? 's' : ''} dated before the count date ${r.beforeOpening > 1 ? 'are' : 'is'} already in the opening stock.` : null} />
            </article>
          ))}
        </div>
      )}
    </Section>
  )
}

function Row({ label, values, emptyText = '—' }: { label: string; values: Array<number | null>; emptyText?: string }) {
  return (
    <tr className="border-b border-border/60">
      <td className="py-1.5 text-muted-foreground">{label}</td>
      {values.map((v, i) => (
        <td key={i} className="py-1.5 text-right font-mono">
          {v === null ? <span className="font-sans text-2xs italic text-muted-foreground">{emptyText}</span> : qty(v)}
        </td>
      ))}
    </tr>
  )
}

function openingLabel(opening: TraderOpening | null): string {
  return opening ? `Opening counted at the start of ${formatDate(opening.asOf)}` : 'No opening stock entered — counted from all records'
}

/** Says plainly when a unit's total leaves records out (no actual measurement in that unit). */
function Notes({ incomplete, what, beforeOpening }: { incomplete: TraderIncompleteCounts; what: string; beforeOpening?: string | null }) {
  const lines = UNITS.filter((u) => incomplete[u.key] > 0).map(
    (u) =>
      `${u.label} total is incomplete: ${incomplete[u.key]} ${what}${incomplete[u.key] > 1 ? 's have' : ' has'} no actual ${u.label} measurement (estimates are not counted).`,
  )
  if (beforeOpening) lines.push(beforeOpening)
  if (lines.length === 0) return null
  return (
    <ul className="mt-3 space-y-1 text-2xs text-muted-foreground">
      {lines.map((line) => (
        <li key={line} className="flex items-start gap-1.5">
          <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0 text-brass-700" aria-hidden />
          {line}
        </li>
      ))}
    </ul>
  )
}

function FinishedGoodsSection({ items, unassigned }: { items: TraderFinishedStock[]; unassigned: TraderStock['unassigned'] }) {
  const [filter, setFilter] = useState<Filter>('all')
  const counts = useMemo(() => ({ alerts: items.filter(hasAlert).length, inStock: items.filter(hasStock).length }), [items])
  const shown = items.filter((p) => (filter === 'alerts' ? hasAlert(p) : filter === 'inStock' ? hasStock(p) : true))

  const tabs: Array<{ value: Filter; label: string }> = [
    { value: 'all', label: 'All Products' },
    { value: 'alerts', label: `Stock Alerts (${counts.alerts})` },
    { value: 'inStock', label: `In Stock (${counts.inStock})` },
  ]

  return (
    <Section
      title="Finished Goods Stock"
      description="Opening + Production − Exported, per product. TON and Feet are counted separately, never converted."
      icon={Boxes}
    >
      <div className="mb-4 flex flex-col gap-3 rounded-lg border border-border bg-secondary/30 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[0.8125rem] text-muted-foreground">
          Total Products: <span className="font-medium text-foreground">{items.length}</span>
          <span className="mx-2" aria-hidden>•</span>
          Production: <span className="font-medium text-foreground">{NOT_RECORDED}</span>
        </p>
        <div role="tablist" aria-label="Filter products" className="flex max-w-full gap-1 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={filter === t.value}
              onClick={() => setFilter(t.value)}
              className={cn(
                'shrink-0 whitespace-nowrap rounded-md border px-3 py-1.5 text-[0.8125rem] transition-colors',
                filter === t.value ? 'border-border bg-card font-medium text-foreground shadow-sm' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-[0.8125rem] text-muted-foreground">
          {filter === 'alerts' ? 'No stock alerts — no product is below zero.' : 'No product has stock available yet.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => (
            <article key={p.productId} aria-label={`${p.name} stock`} className="flex min-w-0 flex-col rounded-xl border border-border bg-card p-4 shadow-card">
              <header className="mb-1 flex items-start justify-between gap-2">
                <h3 className="min-w-0 truncate text-base font-semibold leading-tight" title={p.name}>
                  {p.name}
                </h3>
                {p.code && <span className="shrink-0 rounded-md bg-secondary px-2 py-0.5 text-2xs font-medium text-muted-foreground">{p.code}</span>}
              </header>
              <p className="mb-3 text-2xs text-muted-foreground">{openingLabel(p.opening)}</p>
              {p.legacyImports > 0 && (
                <p className="mb-3 rounded-md border border-brass-300 bg-brass-50/60 px-2 py-1 text-2xs text-foreground/80">
                  Includes {p.legacyImports} legacy import{p.legacyImports > 1 ? 's' : ''} — Legacy — Pending Classification
                </p>
              )}
              <div className="space-y-3">
                {UNITS.map((u) => (
                  <FinishedUnit key={u.key} unit={u.label} line={p[u.key]} showLegacy={p.legacyImports > 0} />
                ))}
              </div>
              <Notes
                incomplete={p.incomplete}
                what="record"
                beforeOpening={
                  p.beforeOpening.exportLines + p.beforeOpening.legacyImports > 0
                    ? `${p.beforeOpening.exportLines + p.beforeOpening.legacyImports} record(s) dated before the count date are already in the opening stock.`
                    : null
                }
              />
            </article>
          ))}
        </div>
      )}

      {unassigned.count > 0 && (
        <div className="mt-4 rounded-lg border border-brass-300 bg-brass-50/60 px-3 py-2 text-xs text-foreground/80">
          <p className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brass-700" aria-hidden />
            <span>
              <span className="font-medium">Legacy — Pending Classification, unassigned:</span> {unassigned.count} older import{unassigned.count > 1 ? 's have' : ' has'} no product
              {' '}({[unassigned.ton ? `${qty(unassigned.ton)} TON` : null, unassigned.feet ? `${qty(unassigned.feet)} Feet` : null].filter(Boolean).join(' · ') || 'no quantity'})
              {' '}and {unassigned.count > 1 ? 'are' : 'is'} counted in no stock until classified.
              {unassigned.references.filter(Boolean).length > 0 && <span className="text-muted-foreground"> {unassigned.references.filter(Boolean).join(', ')}</span>}
            </span>
          </p>
        </div>
      )}
    </Section>
  )
}

function FinishedUnit({ unit, line, showLegacy }: { unit: 'TON' | 'Feet'; line: TraderFinishedStockUnit; showLegacy: boolean }) {
  const alert = line.current < 0
  return (
    <div className={cn('rounded-lg border px-3.5 py-3', alert ? 'border-destructive/40 bg-destructive/10' : 'border-border bg-card')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">{unit} Stock</p>
          <p className="mt-2 truncate">
            <span className={cn('text-xl font-semibold', alert && 'text-destructive')}>
              {qty(line.current)} {unit}
            </span>
            {!alert && <span className="ml-1.5 text-[0.8125rem] text-muted-foreground">Available</span>}
          </p>
        </div>
        <dl className="shrink-0 space-y-0.5 text-right text-xs">
          <div>
            <dt className="inline text-muted-foreground">Opening: </dt>
            <dd className="inline font-medium">{line.opening === null ? <span className="italic text-muted-foreground">Not counted</span> : qty(line.opening)}</dd>
          </div>
          {showLegacy && (
            <div>
              <dt className="inline text-muted-foreground">Legacy imports: </dt>
              <dd className="inline font-medium">{qty(line.legacyImported)}</dd>
            </div>
          )}
          <div>
            <dt className="inline text-muted-foreground">Production: </dt>
            <dd className="inline italic text-muted-foreground">{line.produced === null ? NOT_RECORDED : qty(line.produced)}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Exported: </dt>
            <dd className="inline font-medium">{qty(line.exported)}</dd>
          </div>
        </dl>
      </div>
      {alert && (
        <p className="mt-2 flex items-center gap-1.5 text-2xs text-destructive">
          <TriangleAlert className="h-3 w-3 shrink-0" aria-hidden />
          Below zero in {unit} ({qty(line.current)}) — exported past the stock by an authorized override, or opening not counted
        </p>
      )}
    </div>
  )
}
