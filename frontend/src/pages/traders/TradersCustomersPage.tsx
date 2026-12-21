import { useState } from 'react'
import { BookOpen, Pencil, Plus, Save, Trash2, Users, Wallet, X } from 'lucide-react'
import { Field } from '@/components/Field'
import { Section } from '@/components/PageHeader'
import { PageSkeleton } from '@/components/PageSkeleton'
import { StatCard, StatGrid } from '@/components/StatCard'
import { Money, Num } from '@/components/Money'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DatePicker } from '@/components/ui/date-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CustomerLedgerDialog } from '@/features/traders/CustomerLedgerDialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useTradersData } from '@/features/traders/TradersData'
import { usePageHeader } from '@/hooks/usePageHeader'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { tradersService, type CustomerInput } from '@/services/api/tradersService'
import type { Customer } from '@/types'
import { formatCurrency, todayISO } from '@/utils/format'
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
  const blankOpening = () => ({ amount: '', type: 'due' as 'due' | 'advance', date: todayISO(), note: '' })
  const [opening, setOpening] = useState(blankOpening)
  const [openingError, setOpeningError] = useState('')
  const [ledgerOf, setLedgerOf] = useState<Customer | null>(null)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [removing, setRemoving] = useState<Customer | null>(null)
  const [nameError, setNameError] = useState('')
  const [busy, setBusy] = useState(false)

  const close = () => { setForm(null); setEditing(null); setOpening(blankOpening()); setOpeningError(''); setNameError('') }

  usePageHeader({
    title: 'Customers',
    description: 'Bhuiyan Traders’ customers and what each one owes',
  })

  if (loading) return <PageSkeleton />

  const dues = customerDues(data.customers, data.customerTransactions)
  const invoices = (id: string) => data.exports.filter((e) => e.customerId === id).length
  // Same split as the table: positive balance = due, negative = advance.
  let totalDue = 0
  let totalAdvance = 0
  for (const balance of dues.values()) {
    if (balance > 0) totalDue += balance
    else totalAdvance -= balance
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form) return
    if (!form.name.trim()) { setNameError('Enter the customer name'); return }
    const amount = opening.amount.trim() === '' ? 0 : Number(opening.amount)
    if (!editing && (!Number.isFinite(amount) || amount < 0)) { setOpeningError('Enter a positive amount, or leave it empty'); return }
    setOpeningError('')
    setBusy(true)
    // Opening balance can only be set when the customer is created — it becomes one dated entry on their ledger.
    const input: CustomerInput = {
      ...form,
      name: form.name.trim(),
      ...(editing || amount === 0
        ? {}
        : { opening_balance: amount, opening_balance_type: opening.type, opening_balance_date: opening.date, opening_balance_note: opening.note.trim() || undefined }),
    }
    const ok = editing
      ? await save(() => tradersService.updateCustomer(editing.id, input), 'Customer updated')
      : await save(() => tradersService.createCustomer(input), `${input.name} added`)
    setBusy(false)
    if (ok) close()
  }

  return (
    <div className="space-y-4">
      <StatGrid columns={3}>
        <StatCard label="Customers" icon={Users} accent="primary" value={<Num value={data.customers.length} size="2xl" className="font-bold" />} />
        <StatCard label="Total outstanding due" icon={Wallet} accent={totalDue > 0 ? 'primary' : 'success'} value={<Money value={totalDue} size="2xl" weight="bold" tone={totalDue > 0 ? 'negative' : 'positive'} />} />
        <StatCard label="Total customer advance" icon={Wallet} accent="brass" value={<Money value={totalAdvance} size="2xl" weight="bold" tone="positive" />} />
      </StatGrid>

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
            {editing ? (
              <Field label="Opening balance" htmlFor="tc-opening" hint="Set when the customer was created — see their ledger">
                <Input id="tc-opening" disabled value={formatCurrency(Math.abs(editing.openingBalance ?? 0)) + ((editing.openingBalance ?? 0) < 0 ? ' advance' : (editing.openingBalance ?? 0) > 0 ? ' due' : '')} />
              </Field>
            ) : (
              <fieldset className="grid gap-3 rounded-lg border border-border p-3 sm:col-span-2 sm:grid-cols-2 xl:col-span-5 xl:grid-cols-4">
                <legend className="px-1 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Opening balance (optional)</legend>
                <Field label="Amount (৳)" htmlFor="tc-opening" error={openingError} hint="From before this system; leave empty for none">
                  <Input id="tc-opening" type="number" inputMode="decimal" min={0} step="any" value={opening.amount} onChange={(e) => setOpening({ ...opening, amount: e.target.value })} />
                </Field>
                <Field label="Balance type" htmlFor="tc-opening-type">
                  <Select value={opening.type} onValueChange={(type) => setOpening({ ...opening, type: type as 'due' | 'advance' })}>
                    <SelectTrigger id="tc-opening-type"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="due">Due — they owe us</SelectItem>
                      <SelectItem value="advance">Advance — paid ahead</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Effective date" htmlFor="tc-opening-date">
                  <DatePicker id="tc-opening-date" value={opening.date} max={todayISO()} onChange={(date) => setOpening({ ...opening, date })} />
                </Field>
                <Field label="Details (optional)" htmlFor="tc-opening-note">
                  <Input id="tc-opening-note" value={opening.note} onChange={(e) => setOpening({ ...opening, note: e.target.value })} placeholder="From the old ledger book" />
                </Field>
              </fieldset>
            )}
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
        <Button size="sm" onClick={() => { setEditing(null); setOpening(blankOpening()); setOpeningError(''); setNameError(''); setForm(blank) }}>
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
            <TableHead numeric>Advance</TableHead>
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
              {/* Like Industry: a negative balance is money paid in advance, not a negative due. */}
              <TableCell numeric className={(dues.get(c.id) ?? 0) > 0 ? 'font-semibold text-destructive' : 'text-muted-foreground'}>{formatCurrency(Math.max(0, dues.get(c.id) ?? 0))}</TableCell>
              <TableCell numeric className={(dues.get(c.id) ?? 0) < 0 ? 'font-semibold text-success-700' : 'text-muted-foreground'}>{formatCurrency(Math.max(0, -(dues.get(c.id) ?? 0)))}</TableCell>
              <TableCell numeric>
                <div className="flex justify-end gap-1">
                  <Button size="icon-sm" variant="ghost" aria-label={`Ledger of ${c.name}`} title="Customer ledger" onClick={() => setLedgerOf(c)}>
                    <BookOpen />
                  </Button>
                  {canEdit && (
                    <>
                      <Button size="icon-sm" variant="ghost" aria-label={`Edit ${c.name}`} onClick={() => { setEditing(c); setNameError(''); setForm({ name: c.name, phone: c.phone ?? '', company: c.company ?? '', address: c.address ?? '' }) }}>
                        <Pencil />
                      </Button>
                      <Button size="icon-sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive disabled:opacity-30" disabled={invoices(c.id) > 0 || data.moneyReceipts.some((r) => r.customerId === c.id)} aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c)}>
                        <Trash2 />
                      </Button>
                    </>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <CustomerLedgerDialog customer={ledgerOf} onClose={() => setLedgerOf(null)} />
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

