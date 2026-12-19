import { useMemo, useState } from 'react'
import { Package, Pencil, Plus, Save, Trash2, X } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { PageSkeleton } from '@/components/PageSkeleton'
import { Field } from '@/components/Field'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge, Switch } from '@/components/ui/misc'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useTradersData } from '@/features/traders/TradersData'
import { OpeningStockPanel } from '@/features/traders/OpeningStockPanel'
import { usePageHeader } from '@/hooks/usePageHeader'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { tradersService, type ProductInput } from '@/services/api/tradersService'
import type { Product } from '@/types'
import { formatCurrency } from '@/utils/format'

const blank: ProductInput = { name: '', code: '', unit: 'Ton', active: true, defaultPricePerTon: null, defaultPricePerFeet: null }

/**
 * /bhuiyantraders/products — Bhuiyan Traders' own product list (separate from
 * Industry's). Products are never deleted: invoices refer to them, so a
 * product that's no longer sold is deactivated — it disappears from new
 * export lines but keeps its history.
 *
 * Opening stock for each raw material and product is entered here too.
 */
export default function TradersProductsPage() {
  const { data, loading, save } = useTradersData()
  const canEdit = usePermission(PERMISSIONS.TRADERS_SETTINGS_EDIT)
  const [form, setForm] = useState<ProductInput | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<Product | null>(null)

  const usage = useMemo(() => {
    const count = new Map<string, number>()
    for (const e of data.exports) for (const i of e.items) count.set(i.productId, (count.get(i.productId) ?? 0) + 1)
    return count
  }, [data.exports])

  usePageHeader({
    title: 'Products',
    description: 'Products, default rates and opening stock.',
  })

  if (loading) return <PageSkeleton />

  const startEdit = (p: Product) => {
    setEditingId(p.id)
    setErrors({})
    setForm({ name: p.name, code: p.code, unit: p.unit || 'Ton', description: p.description, active: p.active, defaultPricePerTon: p.defaultPricePerTon ?? null, defaultPricePerFeet: p.defaultPricePerFeet ?? null })
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form) return
    const next: Record<string, string> = {}
    if (!form.name.trim()) next.name = 'Enter the product name'
    if (!form.code.trim()) next.code = 'Enter a short code'
    else if (data.products.some((p) => p.id !== editingId && p.code.toLowerCase() === form.code.trim().toLowerCase())) next.code = 'Another product already uses this code'
    setErrors(next)
    if (Object.keys(next).length) return

    setBusy(true)
    const input = { ...form, name: form.name.trim(), code: form.code.trim().toUpperCase() }
    const ok = editingId
      ? await save(() => tradersService.updateProduct(editingId, input), 'Product updated')
      : await save(() => tradersService.createProduct(input), `${input.name} added`)
    setBusy(false)
    if (ok) setForm(null)
  }

  const price = (v: number | null | undefined) => (v == null ? '' : String(v))
  const num = (v: string) => (v === '' ? null : Number(v))

  return (
    <div className="space-y-4">
      {form && (
        <Section title={editingId ? 'Edit product' : 'New product'} icon={Package} actions={<Button variant="ghost" size="sm" onClick={() => setForm(null)}><X />Close</Button>}>
          <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field label="Name" htmlFor="tp-name" error={errors.name}>
              <Input id="tp-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="3/4 Size Limestone" />
            </Field>
            <Field label="Code" htmlFor="tp-code" error={errors.code}>
              <Input id="tp-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="TR-34" />
            </Field>
            <Field label="Default price per TON" htmlFor="tp-ton" hint="Prefilled on export lines billed in TON">
              <Input id="tp-ton" type="number" inputMode="decimal" min={0} step="any" value={price(form.defaultPricePerTon)} onChange={(e) => setForm({ ...form, defaultPricePerTon: num(e.target.value) })} />
            </Field>
            <Field label="Default price per Feet" htmlFor="tp-feet" hint="Prefilled on export lines billed in Feet">
              <Input id="tp-feet" type="number" inputMode="decimal" min={0} step="any" value={price(form.defaultPricePerFeet)} onChange={(e) => setForm({ ...form, defaultPricePerFeet: num(e.target.value) })} />
            </Field>
            <div className="flex items-center gap-2 sm:col-span-2 xl:col-span-4">
              <Switch id="tp-active" checked={form.active} onCheckedChange={(active) => setForm({ ...form, active })} />
              <label htmlFor="tp-active" className="text-[0.8125rem]">Active — offered on new export lines</label>
              <Button type="submit" className="ml-auto" loading={busy}>
                <Save />
                {editingId ? 'Save product' : 'Add product'}
              </Button>
            </div>
          </form>
        </Section>
      )}

      <Section title="Product list" actions={canEdit && !form ? (
        <Button size="sm" onClick={() => { setForm(blank); setEditingId(null); setErrors({}) }}>
          <Plus />
          Add product
        </Button>
      ) : undefined}description={`${data.products.filter((p) => p.active).length} active of ${data.products.length}`} noPadding>
        {data.products.length === 0 ? (
          <EmptyState icon={Package} size="sm" title="No products yet" description="Add the products Bhuiyan Traders sells." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>Code</TableHead>
                <TableHead numeric>Price / TON</TableHead>
                <TableHead numeric>Price / Feet</TableHead>
                <TableHead numeric>Used on</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.products.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{p.code}</TableCell>
                  <TableCell numeric>{p.defaultPricePerTon != null ? formatCurrency(p.defaultPricePerTon) : '—'}</TableCell>
                  <TableCell numeric>{p.defaultPricePerFeet != null ? formatCurrency(p.defaultPricePerFeet) : '—'}</TableCell>
                  <TableCell numeric className="text-muted-foreground">{usage.get(p.id) ?? 0} lines</TableCell>
                  <TableCell>{p.active ? <Badge variant="success">Active</Badge> : <Badge variant="outline">Inactive</Badge>}</TableCell>
                  <TableCell numeric>
                    {canEdit && (
                      <div className="flex items-center justify-end gap-2">
                        <Button size="icon-sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => startEdit(p)}>
                          <Pencil />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                          disabled={(usage.get(p.id) ?? 0) > 0}
                          title={(usage.get(p.id) ?? 0) > 0 ? 'Used on invoices — deactivate it from Edit instead' : undefined}
                          aria-label={`Delete ${p.name}`}
                          onClick={() => setRemoving(p)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <OpeningStockPanel
        stock={data.stock}
        canEdit={canEdit}
        onSave={(input) => save(() => tradersService.saveOpeningStock(input), 'Opening stock saved')}
        onRemove={(id, reason) => save(() => tradersService.removeOpeningStock(id, reason), 'Opening stock removed')}
        loadRemovalPreview={(id) => tradersService.openingRemovalPreview(id)}
      />

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={removing ? `Delete ${removing.name}?` : ''}
        description="Only products not used on any invoice can be deleted."
        confirmLabel="Delete product"
        onConfirm={async () => {
          if (removing) {
            if (removing.id === editingId) setForm(null)
            await save(() => tradersService.removeProduct(removing.id), `${removing.name} deleted`)
          }
        }}
      />
    </div>
  )
}
