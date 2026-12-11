import { useMemo, useState } from 'react'
import { Boxes, TriangleAlert } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import type { TraderStock, TraderStockLine } from '@/types'
import { cn } from '@/utils/cn'

const qty = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 })

type Filter = 'all' | 'alerts' | 'inStock'
type ProductStock = TraderStock['products'][number]

const hasAlert = (p: ProductStock) => p.ton.available < 0 || p.feet.available < 0
const hasStock = (p: ProductStock) => p.ton.available > 0 || p.feet.available > 0

/**
 * Product Stock Overview (Traders Dashboard) — the backend-calculated stock
 * (TradersStockService, delivered with the Traders bootstrap), refreshed with
 * everything else after any import/export save, edit or cancel.
 *
 * TON and Feet are separate boxes, each counted only from records billed in
 * that unit — never converted, so never double-counted. A box whose exports
 * exceed its imports is shown as a stock alert.
 */
export function ProductStockOverview({ stock }: { stock: TraderStock }) {
  const [filter, setFilter] = useState<Filter>('all')

  const counts = useMemo(
    () => ({ alerts: stock.products.filter(hasAlert).length, inStock: stock.products.filter(hasStock).length }),
    [stock.products],
  )
  const shown = stock.products.filter((p) => (filter === 'alerts' ? hasAlert(p) : filter === 'inStock' ? hasStock(p) : true))

  const tabs: Array<{ value: Filter; label: string }> = [
    { value: 'all', label: 'All Products' },
    { value: 'alerts', label: `Stock Alerts (${counts.alerts})` },
    { value: 'inStock', label: `In Stock (${counts.inStock})` },
  ]

  return (
    <Section
      title="Product Stock Overview"
      description="Imported − exported, per product. TON and Feet are counted separately in the unit each record was billed in."
      icon={Boxes}
    >
      <div className="mb-4 flex flex-col gap-3 rounded-lg border border-border bg-secondary/30 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[0.8125rem] text-muted-foreground">
          Total Products: <span className="font-medium text-foreground">{stock.products.length}</span>
          <span className="mx-2" aria-hidden>•</span>
          Showing: <span className="font-medium text-foreground">TON &amp; Feet Stock</span>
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
                filter === t.value
                  ? 'border-border bg-card font-medium text-foreground shadow-sm'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-[0.8125rem] text-muted-foreground">
          {filter === 'alerts' ? 'No stock alerts — no product has more exported than imported.' : 'No product has stock available yet.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => (
            <article key={p.productId} className="flex min-w-0 flex-col rounded-xl border border-border bg-card p-4 shadow-card">
              <header className="mb-3 flex items-start justify-between gap-2">
                <h3 className="min-w-0 truncate text-base font-semibold leading-tight" title={p.name}>
                  {p.name}
                </h3>
                {p.code && (
                  <span className="shrink-0 rounded-md bg-secondary px-2 py-0.5 text-2xs font-medium text-muted-foreground">{p.code}</span>
                )}
              </header>
              <div className="space-y-3">
                <UnitStock unit="TON" line={p.ton} />
                <UnitStock unit="FEET" line={p.feet} />
              </div>
            </article>
          ))}
        </div>
      )}

      {stock.unassigned.count > 0 && (
        <p className="mt-4 flex items-start gap-2 rounded-lg border border-brass-300 bg-brass-50/60 px-3 py-2 text-xs text-foreground/80">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brass-700" aria-hidden />
          <span>
            {stock.unassigned.count} older import{stock.unassigned.count > 1 ? 's have' : ' has'} no product
            {' '}({[stock.unassigned.ton ? `${qty(stock.unassigned.ton)} TON` : null, stock.unassigned.feet ? `${qty(stock.unassigned.feet)} Feet` : null].filter(Boolean).join(' · ')})
            {' '}and {stock.unassigned.count > 1 ? 'are' : 'is'} not in any card. Edit {stock.unassigned.count > 1 ? 'them' : 'it'} on the Import page and choose a product.
          </span>
        </p>
      )}
    </Section>
  )
}

function UnitStock({ unit, line }: { unit: 'TON' | 'FEET'; line: TraderStockLine }) {
  const alert = line.available < 0
  return (
    <div className={cn('rounded-lg border px-3.5 py-3', alert ? 'border-destructive/40 bg-destructive/10' : 'border-border bg-card')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">{unit} Stock</p>
          <p className="mt-2 truncate">
            <span className={cn('text-xl font-semibold', alert && 'text-destructive')}>
              {qty(line.available)} {unit}
            </span>
            {!alert && <span className="ml-1.5 text-[0.8125rem] text-muted-foreground">Available</span>}
          </p>
        </div>
        <dl className="shrink-0 space-y-0.5 text-right text-xs">
          {alert && <p className="mb-1 font-medium text-destructive">Alert: {qty(line.available)} {unit}</p>}
          <div>
            <dt className="inline text-muted-foreground">Imported: </dt>
            <dd className="inline font-medium">{qty(line.imported)}</dd>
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
          More exported than imported in {unit === 'TON' ? 'TON' : 'Feet'} ({qty(line.available)} deficit)
        </p>
      )}
    </div>
  )
}
