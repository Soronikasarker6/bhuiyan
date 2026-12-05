import { useState } from 'react'
import { Pencil, Trash2, Users } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { PageSkeleton } from '@/components/PageSkeleton'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useTradersData } from '@/features/traders/TradersData'
import { usePageHeader } from '@/hooks/usePageHeader'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { tradersService, type CustomerInput } from '@/services/api/tradersService'
import type { Customer } from '@/types'
import { formatCurrency } from '@/utils/format'
import { customerDues } from '@/utils/tradersReports'

/**
 * /bhuiyan_trader/customers — Bhuiyan Traders' own customers (separate from
 * Industry's), managed here and picked from a dropdown on the Export form.
 * Adding needs TRADERS_EXPORT_CREATE; editing/removing TRADERS_SETTINGS_EDIT.
 */
export default function TradersCustomersPage() {
  const { loading } = useTradersData()
  const canAdd = usePermission(PERMISSIONS.TRADERS_EXPORT_CREATE)
  const canEdit = usePermission(PERMISSIONS.TRADERS_SETTINGS_EDIT)

  usePageHeader({
    title: 'Customers',
    description: 'Bhuiyan Traders’ customers and what each one owes — separate from Bhuiyan Industry’s customers.',
  })

  if (loading) return <PageSkeleton />
  return <CustomersPanel canAdd={canAdd} canEdit={canEdit} />
}

function CustomersPanel({ canAdd, canEdit }: { canAdd: boolean; canEdit: boolean }) {
  const { data, save } = useTradersData()
  const blank: CustomerInput = { name: '', phone: '', company: '', address: '' }
  const [opening, setOpening] = useState('')
  const [form, setForm] = useState<CustomerInput>(blank)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [removing, setRemoving] = useState<Customer | null>(null)
  const [busy, setBusy] = useState(false)
  const dues = customerDues(data.customers, data.customerTransactions)
  const invoices = (id: string) => data.exports.filter((e) => e.customerId === id).length

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.name.trim()) return
    setBusy(true)
    // Opening balance can only be set when the customer is created (it becomes their first ledger entry).
    const input = { ...form, name: form.name.trim(), ...(editing ? {} : { opening_balance: Number(opening) || 0 }) }
    const ok = editing
      ? await save(() => tradersService.updateCustomer(editing.id, input), 'Customer updated')
      : await save(() => tradersService.createCustomer(input), `${input.name} added`)
    setBusy(false)
    if (ok) {
      setForm(blank)
      setOpening('')
      setEditing(null)
    }
  }

  return (
    <Section title="Customers" description="Bhuiyan Traders’ own customers — separate from Bhuiyan Industry’s." icon={Users} noPadding>
      {(canAdd || editing) && (
        <form onSubmit={submit} noValidate className="grid gap-2 border-b border-border p-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1fr_9rem_auto]">
          <Input placeholder="Customer name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label="Customer name" />
          <Input placeholder="Phone" value={form.phone ?? ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} aria-label="Phone" />
          <Input placeholder="Company" value={form.company ?? ''} onChange={(e) => setForm({ ...form, company: e.target.value })} aria-label="Company" />
          <Input placeholder="Address" value={form.address ?? ''} onChange={(e) => setForm({ ...form, address: e.target.value })} aria-label="Address" />
          <Input
            type="number"
            inputMode="decimal"
            step="any"
            placeholder={editing ? 'Opening: fixed' : 'Opening balance'}
            title={editing ? `Opening balance ${formatCurrency(editing.openingBalance)} — set when the customer was created` : 'Already owed before using this system (negative = advance)'}
            disabled={Boolean(editing)}
            value={editing ? String(editing.openingBalance ?? 0) : opening}
            onChange={(e) => setOpening(e.target.value)}
            aria-label="Opening balance"
          />
          <div className="flex gap-1.5">
            <Button type="submit" size="sm" loading={busy} disabled={!form.name.trim()}>{editing ? 'Save' : 'Add customer'}</Button>
            {editing && <Button type="button" size="sm" variant="ghost" onClick={() => { setEditing(null); setForm(blank) }}>Cancel</Button>}
          </div>
        </form>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Customer</TableHead>
            <TableHead>Phone</TableHead>
            <TableHead numeric>Invoices</TableHead>
            <TableHead numeric>Due</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.customers.map((c) => (
            <TableRow key={c.id}>
              <TableCell>
                <span className="font-medium">{c.name}</span>
                {c.company && <span className="block text-2xs text-muted-foreground">{c.company}</span>}
              </TableCell>
              <TableCell className="text-muted-foreground">{c.phone || '—'}</TableCell>
              <TableCell numeric>{invoices(c.id)}</TableCell>
              <TableCell numeric className={(dues.get(c.id) ?? 0) > 0 ? 'font-semibold text-destructive' : ''}>{formatCurrency(dues.get(c.id) ?? 0)}</TableCell>
              <TableCell numeric>
                {canEdit && (
                  <div className="flex justify-end gap-1">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${c.name}`} onClick={() => { setEditing(c); setForm({ name: c.name, phone: c.phone ?? '', company: c.company ?? '', address: c.address ?? '' }) }}>
                      <Pencil />
                    </Button>
                    <Button size="icon-sm" variant="ghost" className="hover:text-destructive disabled:opacity-30" disabled={invoices(c.id) > 0} aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c)}>
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={removing ? `Remove ${removing.name}?` : ''}
        description="Only customers with no invoices or payments can be removed."
        confirmLabel="Remove customer"
        onConfirm={async () => {
          if (removing) await save(() => tradersService.removeCustomer(removing.id), `${removing.name} removed`)
        }}
      />
    </Section>
  )
}

