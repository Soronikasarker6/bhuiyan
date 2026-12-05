import { useEffect, useState } from 'react'
import { Building2, Pencil, Ruler, Save, Tags, Trash2, Users } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { PageSkeleton } from '@/components/PageSkeleton'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/misc'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AccountsPanel } from '@/features/ledger/AccountsPanel'
import { useTradersData, useTradersLedgerSource } from '@/features/traders/TradersData'
import { usePageHeader } from '@/hooks/usePageHeader'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { tradersService, type CustomerInput } from '@/services/api/tradersService'
import type { Category, Customer, Direction, TradersSettings, TraderUnit } from '@/types'
import { formatCurrency } from '@/utils/format'
import { customerDues } from '@/utils/tradersReports'

/**
 * /bhuiyan_trader/settings — Bhuiyan Traders' own configuration. Everything
 * here is saved in Traders' books (/traders endpoints); nothing changes
 * Bhuiyan Industry's settings, and Industry's Settings never change these.
 * Viewing needs TRADERS_SETTINGS_VIEW; changing needs TRADERS_SETTINGS_EDIT.
 */
export default function TradersSettingsPage() {
  const { loading } = useTradersData()
  const canEdit = usePermission(PERMISSIONS.TRADERS_SETTINGS_EDIT)
  const [tab, setTab] = useState('units')

  usePageHeader({
    title: 'Settings',
    description: 'Bhuiyan Traders’ company details, units and pricing, customers, accounts and categories — separate from Bhuiyan Industry’s settings.',
  })

  if (loading) return <PageSkeleton />

  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList className="mb-4 flex-wrap">
        <TabsTrigger value="units">Units &amp; pricing</TabsTrigger>
        <TabsTrigger value="company">Company</TabsTrigger>
        <TabsTrigger value="customers">Customers</TabsTrigger>
        <TabsTrigger value="accounts">Accounts</TabsTrigger>
        <TabsTrigger value="categories">Categories</TabsTrigger>
      </TabsList>
      <TabsContent value="units"><UnitsPanel canEdit={canEdit} /></TabsContent>
      <TabsContent value="company"><CompanyPanel canEdit={canEdit} /></TabsContent>
      <TabsContent value="customers"><CustomersPanel canEdit={canEdit} /></TabsContent>
      <TabsContent value="accounts"><AccountsTab canEdit={canEdit} /></TabsContent>
      <TabsContent value="categories"><CategoriesPanel canEdit={canEdit} /></TabsContent>
    </Tabs>
  )
}

function UnitsPanel({ canEdit }: { canEdit: boolean }) {
  const { data, save } = useTradersData()
  const [form, setForm] = useState<TradersSettings>(data.settings)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => setForm(data.settings), [data.settings])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!(form.feetPerTon > 0)) next.feetPerTon = 'Must be more than 0'
    if (!/^[A-Z0-9]{1,10}$/.test(form.invoicePrefix)) next.invoicePrefix = 'Capital letters and digits only, up to 10 (e.g. TRD)'
    setErrors(next)
    if (Object.keys(next).length) return
    setBusy(true)
    await save(() => tradersService.updateSettings(form), 'Settings saved')
    setBusy(false)
  }

  return (
    <Section title="Units & pricing" description="How TON and Feet relate, and how invoices are numbered." icon={Ruler}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Feet per TON (approximate)" htmlFor="ts-factor" error={errors.feetPerTon} hint="Only used to show estimates. Records keep the value they were made with.">
            <Input id="ts-factor" type="number" inputMode="decimal" min={0} step="any" disabled={!canEdit} value={form.feetPerTon || ''} onChange={(e) => setForm({ ...form, feetPerTon: Number(e.target.value) })} />
          </Field>
          <Field label="Default unit" htmlFor="ts-unit" hint="Preselected on new import and export lines">
            <Select value={form.defaultUnit} onValueChange={(v) => setForm({ ...form, defaultUnit: v as TraderUnit })} disabled={!canEdit}>
              <SelectTrigger id="ts-unit"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ton">TON</SelectItem>
                <SelectItem value="feet">Feet</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Invoice prefix" htmlFor="ts-prefix" error={errors.invoicePrefix} hint={`Next invoices look like ${form.invoicePrefix || 'TRD'}-${new Date().getFullYear()}-001`}>
            <Input id="ts-prefix" disabled={!canEdit} value={form.invoicePrefix} onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Note printed on PDFs" htmlFor="ts-footer" hint="Optional — e.g. payment terms">
            <Input id="ts-footer" disabled={!canEdit} value={form.pdfFooterNote} onChange={(e) => setForm({ ...form, pdfFooterNote: e.target.value })} />
          </Field>
        </div>
        <p className="rounded-md border border-border bg-secondary/40 px-3 py-2 text-2xs leading-relaxed text-muted-foreground">
          1 TON ≈ {form.feetPerTon || '—'} Feet. Converted figures are always labelled “estimated” and are never used for prices or totals —
          each record is priced in the unit it was billed in. Changing this value does not change records already saved.
        </p>
        {canEdit && (
          <Button type="submit" loading={busy}>
            <Save />
            Save settings
          </Button>
        )}
      </form>
    </Section>
  )
}

function CompanyPanel({ canEdit }: { canEdit: boolean }) {
  const { data, save } = useTradersData()
  const [form, setForm] = useState(data.profile)
  const [busy, setBusy] = useState(false)
  const [logo, setLogo] = useState<File | null>(null)
  const [removeLogo, setRemoveLogo] = useState(false)
  const [logoError, setLogoError] = useState('')
  useEffect(() => {
    setForm(data.profile)
    setLogo(null)
    setRemoveLogo(false)
  }, [data.profile])
  const preview = logo ? URL.createObjectURL(logo) : removeLogo ? null : data.profile.logoUrl

  const fields: Array<[keyof typeof form, string]> = [
    ['name', 'Company name'],
    ['tagline', 'Tagline'],
    ['ownerName', 'Owner'],
    ['designation', 'Designation'],
    ['phone', 'Phone'],
    ['email', 'Email'],
    ['address', 'Address'],
    ['website', 'Website'],
  ]

  return (
    <Section title="Company" description="Printed on every Bhuiyan Traders document." icon={Building2}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!form.name.trim()) return
          setBusy(true)
          await save(
            () => tradersService.updateProfile({ name: form.name.trim(), tagline: form.tagline, ownerName: form.ownerName, designation: form.designation, phone: form.phone, email: form.email, address: form.address, website: form.website, logo: logo ?? undefined, removeLogo }),
            'Company details saved',
          )
          setBusy(false)
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map(([key, label]) => (
            <Field key={key} label={label} htmlFor={`tc-${key}`}>
              <Input id={`tc-${key}`} disabled={!canEdit} value={(form[key] as string) ?? ''} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
            </Field>
          ))}
        </div>
        <Field label="Logo" htmlFor="tc-logo" error={logoError} hint="PNG or JPG, up to 2 MB. Bhuiyan Traders' own logo — Industry's is not affected.">
          <div className="flex flex-wrap items-center gap-3">
            {preview ? (
              <img src={preview} alt="Bhuiyan Traders logo" className="h-14 w-14 rounded-lg border border-border object-contain" />
            ) : (
              <span className="grid h-14 w-14 place-items-center rounded-lg border border-dashed border-border text-2xs text-muted-foreground">No logo</span>
            )}
            {canEdit && (
              <>
                <input
                  id="tc-logo"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="text-[0.8125rem]"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null
                    setLogoError(file && file.size > 2 * 1024 * 1024 ? 'The logo must be 2 MB or smaller' : '')
                    setLogo(file && file.size <= 2 * 1024 * 1024 ? file : null)
                    setRemoveLogo(false)
                  }}
                />
                {(data.profile.logoUrl || logo) && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => { setLogo(null); setRemoveLogo(true) }}>
                    Remove logo
                  </Button>
                )}
              </>
            )}
          </div>
        </Field>
        {canEdit && (
          <Button type="submit" loading={busy} disabled={!form.name.trim()}>
            <Save />
            Save company details
          </Button>
        )}
      </form>
    </Section>
  )
}

function CustomersPanel({ canEdit }: { canEdit: boolean }) {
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
      {canEdit && (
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

function AccountsTab({ canEdit }: { canEdit: boolean }) {
  const ledger = useTradersLedgerSource()
  return (
    <div className={canEdit ? '' : 'pointer-events-none opacity-80'} aria-disabled={!canEdit}>
      <AccountsPanel
        title="Bhuiyan Traders accounts"
        description="Cash box and bank accounts used by Traders’ imports, exports and ledger."
        accounts={ledger.accounts}
        transactions={ledger.transactions}
        onChange={ledger.updateAccounts}
      />
    </div>
  )
}

function CategoriesPanel({ canEdit }: { canEdit: boolean }) {
  const { data, save } = useTradersData()
  const [name, setName] = useState('')
  const [direction, setDirection] = useState<Direction>('out')
  const [retiring, setRetiring] = useState<Category | null>(null)
  const inUse = (c: Category) => data.transactions.filter((t) => t.category === c.name && t.direction === c.direction).length

  return (
    <Section title="Categories" description="Labels for Bhuiyan Traders’ Cash In and Cash Out entries — separate from Industry’s." icon={Tags} noPadding>
      {canEdit && (
        <form
          noValidate
          className="flex flex-wrap items-end gap-2 border-b border-border p-3"
          onSubmit={async (event) => {
            event.preventDefault()
            const trimmed = name.trim()
            if (!trimmed) return
            if (data.categories.some((c) => c.direction === direction && c.name.toLowerCase() === trimmed.toLowerCase())) return
            if (await save(() => tradersService.createCategory(trimmed, direction), `${trimmed} added`)) setName('')
          }}
        >
          <Input className="max-w-xs" placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} aria-label="New category name" />
          <div className="w-36">
            <Select value={direction} onValueChange={(v) => setDirection(v as Direction)}>
              <SelectTrigger id="tcat-dir"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="in">Cash In</SelectItem>
                <SelectItem value="out">Cash Out</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" size="sm" disabled={!name.trim()}>Add category</Button>
        </form>
      )}
      <div className="grid gap-4 p-3 md:grid-cols-2">
        {(['in', 'out'] as Direction[]).map((dir) => (
          <div key={dir}>
            <p className="mb-2 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">{dir === 'in' ? 'Cash In' : 'Cash Out'}</p>
            <ul className="space-y-1">
              {data.categories.filter((c) => c.direction === dir).map((c) => (
                <li key={c.id} className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5 text-[0.8125rem]">
                  <span>{c.name}</span>
                  <span className="flex items-center gap-2">
                    {inUse(c) > 0 && <Badge variant="outline" className="font-normal">{inUse(c)} entries</Badge>}
                    {canEdit && (
                      <Button size="icon-sm" variant="ghost" className="hover:text-destructive" aria-label={`Retire ${c.name}`} onClick={() => setRetiring(c)}>
                        <Trash2 />
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <ConfirmDialog
        open={retiring !== null}
        onOpenChange={(open) => !open && setRetiring(null)}
        title={retiring ? `Retire ${retiring.name}?` : ''}
        description="It stops being offered for new entries. Entries already filed under it keep the name."
        confirmLabel="Retire category"
        onConfirm={async () => {
          if (retiring) await save(() => tradersService.removeCategory(retiring.id), `${retiring.name} retired`)
        }}
      />
    </Section>
  )
}
