import { useState } from 'react'
import { ClipboardList, Pencil, Save, Trash2, TriangleAlert, X } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { Field } from '@/components/Field'
import { ReasonDialog } from '@/components/ReasonDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DatePicker } from '@/components/ui/date-picker'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { ID, OpeningRemovalPreview, TraderOpening, TraderStock } from '@/types'
import type { OpeningStockInput } from '@/services/api/tradersService'
import { formatDate, todayISO } from '@/utils/format'

const qty = (n: number | null) => (n === null ? null : n.toLocaleString('en-US', { maximumFractionDigits: 3 }))

interface Item {
  key: string
  kind: 'Raw material' | 'Finished product'
  name: string
  rawMaterialId?: ID
  productId?: ID
  opening: TraderOpening | null
}

interface Draft {
  item: Item
  asOf: string
  ton: string
  feet: string
  remarks: string
}

/**
 * Opening stock (Traders → Products): the counted balance of each raw
 * material and finished product at the start of its count date. TON and Feet
 * are entered independently — a blank unit is simply not counted, never
 * worked out from the other. Records dated on or after the count date are
 * added to it; earlier ones are already part of the count.
 */
export function OpeningStockPanel({
  stock,
  canEdit,
  onSave,
  onRemove,
  loadRemovalPreview,
}: {
  stock: TraderStock
  canEdit: boolean
  onSave: (input: OpeningStockInput) => Promise<boolean>
  onRemove: (id: ID, reason: string) => Promise<boolean>
  /** What removal would change — shown in the confirmation before anything is removed. */
  loadRemovalPreview: (id: ID) => Promise<OpeningRemovalPreview>
}) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<Item | null>(null)
  const [preview, setPreview] = useState<OpeningRemovalPreview | 'loading' | 'failed' | null>(null)

  const askRemove = (item: Item) => {
    if (!item.opening) return
    setRemoving(item)
    setPreview('loading')
    loadRemovalPreview(item.opening.id).then(setPreview, () => setPreview('failed'))
  }

  const items: Item[] = [
    ...stock.rawMaterials.map((r) => ({ key: `raw-${r.rawMaterialId}`, kind: 'Raw material' as const, name: r.name, rawMaterialId: r.rawMaterialId, opening: r.opening })),
    ...stock.finished.map((p) => ({ key: `product-${p.productId}`, kind: 'Finished product' as const, name: p.name, productId: p.productId, opening: p.opening })),
  ]

  const edit = (item: Item) => {
    setErrors({})
    setDraft({
      item,
      // Never pre-filled for a new count: it must be the date the physical count was actually taken.
      asOf: item.opening?.asOf ?? '',
      ton: item.opening?.ton != null ? String(item.opening.ton) : '',
      feet: item.opening?.feet != null ? String(item.opening.feet) : '',
      remarks: item.opening?.remarks ?? '',
    })
  }

  const submit = async (event?: { preventDefault: () => void }) => {
    event?.preventDefault()
    if (!draft) return
    const next: Record<string, string> = {}
    const ton = draft.ton.trim() === '' ? null : Number(draft.ton)
    const feet = draft.feet.trim() === '' ? null : Number(draft.feet)
    if (ton === null && feet === null) next.qty = 'Enter the opening quantity in TON, Feet or both'
    if (ton !== null && !(ton >= 0)) next.ton = 'Enter 0 or more'
    if (feet !== null && !(feet >= 0)) next.feet = 'Enter 0 or more'
    if (!draft.asOf) next.asOf = 'Choose the date the physical stock count was taken'
    setErrors(next)
    if (Object.keys(next).length) return

    setBusy(true)
    const ok = await onSave({
      ...(draft.item.rawMaterialId ? { raw_material_id: draft.item.rawMaterialId } : { product_id: draft.item.productId }),
      as_of: draft.asOf,
      ton,
      feet,
      remarks: draft.remarks.trim() || null,
    })
    setBusy(false)
    if (ok) setDraft(null)
  }

  return (
    <Section
      title="Opening stock"
      icon={ClipboardList}
      description="Counted balance at the start of the physical count date. TON and Feet are entered separately; a blank unit is not counted."
      noPadding
    >
      {draft && (
        <form onSubmit={submit} noValidate className="space-y-3 border-b border-border bg-secondary/30 p-3 sm:p-4" aria-label={`Opening stock of ${draft.item.name}`}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[0.8125rem] font-semibold">
              {draft.item.name} <span className="font-normal text-muted-foreground">· {draft.item.kind}</span>
            </p>
            <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>
              <X />
              Close
            </Button>
          </div>
          <p role="note" className="flex items-start gap-2 rounded-md border border-brass-300 bg-brass-50/60 px-3 py-2 text-xs text-foreground/80">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brass-700" aria-hidden />
            <span>
              Use the <span className="font-medium">actual date of the physical stock count</span>. Imports and exports dated on or after it are added to this
              opening; earlier ones are treated as already counted. A wrong date adds old imports/exports again (or leaves real ones out) and the stock will not match.
            </span>
          </p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field required label="Physical count date" htmlFor="os-date" error={errors.asOf} hint="The day the stock was actually counted">
              <DatePicker id="os-date" value={draft.asOf} max={todayISO()} onChange={(asOf) => setDraft({ ...draft, asOf })} />
              {draft.asOf === todayISO() && (
                <p className="mt-1 text-2xs text-brass-700">Today's date — only if the stock was physically counted today. Otherwise pick the day it was counted.</p>
              )}
            </Field>
            <Field label="Opening TON" htmlFor="os-ton" error={errors.ton ?? errors.qty}>
              <Input id="os-ton" type="number" inputMode="decimal" min={0} step="any" placeholder="Not counted" className="font-mono" value={draft.ton} onChange={(e) => setDraft({ ...draft, ton: e.target.value })} />
            </Field>
            <Field label="Opening Feet" htmlFor="os-feet" error={errors.feet}>
              <Input id="os-feet" type="number" inputMode="decimal" min={0} step="any" placeholder="Not counted" className="font-mono" value={draft.feet} onChange={(e) => setDraft({ ...draft, feet: e.target.value })} />
            </Field>
            <Field label="Remarks (optional)" htmlFor="os-remarks">
              <Input id="os-remarks" maxLength={500} value={draft.remarks} onChange={(e) => setDraft({ ...draft, remarks: e.target.value })} />
            </Field>
          </div>
          {/* Enter in a field still submits; the visible button saves on click. */}
          <button type="submit" hidden />
          <div className="flex justify-end">
            <Button loading={busy} onClick={submit}>
              <Save />
              Save opening stock
            </Button>
          </div>
        </form>
      )}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Item</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Physical count date</TableHead>
            <TableHead numeric>TON</TableHead>
            <TableHead numeric>Feet</TableHead>
            <TableHead>Remarks</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.key}>
              <TableCell className="font-medium">{item.name}</TableCell>
              <TableCell className="text-muted-foreground">{item.kind}</TableCell>
              <TableCell className="whitespace-nowrap">
                {item.opening ? (
                  <span className="flex flex-col">
                    <span>{formatDate(item.opening.asOf)}</span>
                    {item.opening.createdAt && <span className="text-2xs text-muted-foreground">Entered {formatDate(item.opening.createdAt.slice(0, 10))}</span>}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Not entered</span>
                )}
              </TableCell>
              <TableCell numeric className="font-mono">{item.opening ? (qty(item.opening.ton) ?? <span className="font-sans text-muted-foreground">Not counted</span>) : '—'}</TableCell>
              <TableCell numeric className="font-mono">{item.opening ? (qty(item.opening.feet) ?? <span className="font-sans text-muted-foreground">Not counted</span>) : '—'}</TableCell>
              <TableCell className="max-w-[16rem] truncate text-muted-foreground">{item.opening?.remarks || '—'}</TableCell>
              <TableCell numeric>
                {canEdit && (
                  <div className="flex items-center justify-end gap-1">
                    <Button size="icon-sm" variant="ghost" aria-label={`${item.opening ? 'Edit' : 'Enter'} opening stock of ${item.name}`} onClick={() => edit(item)}>
                      <Pencil />
                    </Button>
                    {item.opening && (
                      <Button size="icon-sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Remove opening stock of ${item.name}`} onClick={() => askRemove(item)}>
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <ReasonDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRemoving(null)
            setPreview(null)
          }
        }}
        title={removing ? `Remove the opening stock of ${removing.name}?` : ''}
        description="Records dated before the count date will count again, from the first one. The removed opening stays in the audit history."
        confirmLabel="Remove opening stock"
        reasonLabel="Reason for removing"
        requireReason
        onConfirm={async (reason) => {
          if (!removing?.opening || !reason) return
          // A refused removal is reported by `onRemove` (toast); the opening stays as it was.
          await onRemove(removing.opening.id, reason)
          setPreview(null)
        }}
      >
        {removing?.opening && <RemovalSummary opening={removing.opening} preview={preview} />}
      </ReasonDialog>
    </Section>
  )
}

/** What is about to be removed, and how the item's stock changes once its earlier records count again. */
function RemovalSummary({ opening, preview }: { opening: TraderOpening; preview: OpeningRemovalPreview | 'loading' | 'failed' | null }) {
  const show = (n: number | null) => qty(n) ?? 'Not counted'
  return (
    <div className="space-y-2 text-[0.8125rem]" aria-label="Removal preview">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-md border border-border bg-secondary/30 px-3 py-2">
        <dt className="text-muted-foreground">Count date</dt>
        <dd className="font-medium">{formatDate(opening.asOf)}</dd>
        <dt className="text-muted-foreground">Opening TON</dt>
        <dd className="font-mono">{show(opening.ton)}</dd>
        <dt className="text-muted-foreground">Opening Feet</dt>
        <dd className="font-mono">{show(opening.feet)}</dd>
      </dl>
      {preview === 'loading' && <p className="text-2xs text-muted-foreground">Working out the effect on stock…</p>}
      {preview === 'failed' && <p className="text-2xs text-destructive">Could not load the effect on stock. You can still cancel.</p>}
      {preview && typeof preview === 'object' && (
        <>
          <table className="w-full" aria-label="Stock before and after removal">
            <thead>
              <tr className="border-b border-border text-2xs uppercase tracking-wider text-muted-foreground">
                <th className="py-1 text-left font-medium">Stock</th>
                <th className="py-1 text-right font-medium">Now</th>
                <th className="py-1 text-right font-medium">After removal</th>
              </tr>
            </thead>
            <tbody>
              {(['ton', 'feet'] as const).map((u) => (
                <tr key={u} className="border-b border-border/60">
                  <td className="py-1">{u === 'ton' ? 'TON' : 'Feet'}</td>
                  <td className="py-1 text-right font-mono">{qty(preview.current[u])}</td>
                  <td className={`py-1 text-right font-mono font-semibold ${preview.afterRemoval[u] < 0 ? 'text-destructive' : ''}`}>{qty(preview.afterRemoval[u])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-2xs text-muted-foreground">
            {preview.reactivatedRecords} earlier record{preview.reactivatedRecords === 1 ? '' : 's'} will count again.
          </p>
        </>
      )}
    </div>
  )
}
