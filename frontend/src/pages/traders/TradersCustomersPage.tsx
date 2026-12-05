import { useState } from 'react'
import { Pencil, Plus, Save, Trash2, Users, X } from 'lucide-react'
import { Field } from '@/components/Field'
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
 * /bhuiyantraders/customers — Bhuiyan Traders' own customers (separate from
 * Industry's), managed here and picked from a dropdown on the Export form.
 * Adding needs TRADERS_EXPORT_CREATE; editing/removing TRADERS_SETTINGS_EDIT.
 */
export default function TradersCustomersPage() {
  const { data, loading, save } = useTradersData()
  const canAdd = usePermission(PERMISSIONS.TRADERS_EXPORT_CREATE)
  const canEdit = usePermission(PERMISSIONS.TRADERS_SETTINGS_EDIT)
  const blank: CustomerInput = { name: '', phone: '', company: '', address: '' }
  const [form, setForm] = useState<CustomerInput | null>(null)
  const [opening, setOpening] = useState('')
  const [editing, setEditing] = useState<Customer | null>(null)
  const [removing, setRemoving] = useState<Customer | null>(null)
  const [nameError, setNameError] = useState('')
  const [busy, setBusy] = useState(false)

  const close = () => { setForm(null); setEditing(null); setOpening(''); setNameError('') }

  usePageHeader({
    title: 'Customers',
    description: 'Bhuiyan Traders’ customers and what each one owes',
  })

  if (loading) return <PageSkeleton />

  const dues = customerDues(data.customers, data.customerTransactions)
  const invoices = (id: string) => data.exports.filter((e) => e.customerId === id).length

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form) return
    if (!form.name.trim()) { setNameError('Enter the customer name'); return }
    setBusy(true)
    // Opening balance can only be set when the customer is created (it becomes their first ledger entry).
    const input = { ...form, name: form.name.trim(), ...(editing ? {} : { opening_balance: Number(opening) || 0 }) }
    const ok = editing
      ? await save(() => tradersService.updateCustomer(editing.id, input), 'Customer updated')
      : await save(() => tradersService.createCustomer(input), `${input.name} added`)
    setBusy(false)
    if (ok) close()
  }

  return (
    <div className="space-y-4">
      {form && (
        <Section title={editing ? 'Edit customer' : 'New customer'} icon={Users} actions={<Button variant="ghost" size="sm" onClick={close}><X />Close</Button>}>
          <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Field label="Name" htmlFor="tc-name" error={nameError}>
              <Input id="tc-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Phone" htmlFor="tc-phone">
              <Input id="tc-phone" value={form.phone ?? ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </Field>
            <Field label="Company" htmlFor="tc-company">
              <Input id="tc-company" value={form.company ?? ''} onChange={(e) => setForm({ ...form, company: e.target.value })} />
            </Field>
            <Field label="Address" htmlFor="tc-address">
              <Input id="tc-address" value={form.address ?? ''} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
            <Field label="Opening balance" htmlFor="tc-opening" hint={editing ? 'Set when the customer was created' : 'Already owed (negative = advance)'}>
              <Input
                id="tc-opening"
                type="number"
                inputMode="decimal"
                step="any"
                disabled={Boolean(editing)}
                value={editing ? String(editing.openingBalance ?? 0) : opening}
                onChange={(e) => setOpening(e.target.value)}
              />
            </Field>
            <div className="flex sm:col-span-2 xl:col-span-5">
              <Button type="submit" className="ml-auto" loading={busy}>
                <Save />
                {editing ? 'Save customer' : 'Add customer'}
              </Button>
            </div>
          </form>
        </Section>
      )}

    <Section title="Customers" icon={Users} noPadding actions={canAdd && !form ? (
        <Button size="sm" onClick={() => { setEditing(null); setOpening(''); setNameError(''); setForm(blank) }}>
          <Plus />
          Add customer
        </Button>
      ) : undefined}>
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
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${c.name}`} onClick={() => { setEditing(c); setNameError(''); setForm({ name: c.name, phone: c.phone ?? '', company: c.company ?? '', address: c.address ?? '' }) }}>
                      <Pencil />
                    </Button>
                    <Button size="icon-sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive disabled:opacity-30" disabled={invoices(c.id) > 0} aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c)}>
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
    </div>
  )
}

