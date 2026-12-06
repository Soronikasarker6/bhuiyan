import { useCallback, useEffect, useState } from 'react'
import { KeyRound, Pencil, Plus, Save, Trash2, UserCog, X } from 'lucide-react'
import { toast } from 'sonner'
import { Section } from '@/components/PageHeader'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge, Switch } from '@/components/ui/misc'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ResetPasswordDialog } from '@/features/users/ResetPasswordDialog'
import { useAuth } from '@/hooks/useAuth'
import { ApiError } from '@/services/api/httpClient'
import { tradersUserService } from '@/services/api/userService'
import type { AppUser } from '@/types'

interface FormState {
  name: string
  email: string
  role: string
  password: string
  passwordConfirmation: string
  isActive: boolean
}

const blank: FormState = { name: '', email: '', role: 'Staff', password: '', passwordConfirmation: '', isActive: true }

const message = (e: unknown) =>
  e instanceof ApiError ? Object.values(e.errors ?? {})[0]?.[0] ?? e.message : 'Something went wrong'

/**
 * Traders Settings → Users: Bhuiyan Traders' own sign-in accounts, separate
 * from Bhuiyan Industry's. These accounts sign in at /bhuiyantraders and can
 * only open Traders; Industry accounts cannot open Traders.
 */
export function TradersUsersPanel({ canEdit }: { canEdit: boolean }) {
  const { user: me } = useAuth()
  const [users, setUsers] = useState<AppUser[]>([])
  const [roles, setRoles] = useState<string[]>(['Admin', 'Manager', 'Staff'])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<FormState | null>(null)
  const [editing, setEditing] = useState<AppUser | null>(null)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<AppUser | null>(null)
  const [resetting, setResetting] = useState<AppUser | null>(null)

  const load = useCallback(async () => {
    try {
      setUsers(await tradersUserService.list())
    } catch (e) {
      toast.error('Could not load users', { description: message(e) })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    tradersUserService.roles().then((r) => r.length && setRoles(r)).catch(() => undefined)
  }, [load])

  const close = () => { setForm(null); setEditing(null); setErrors({}) }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form) return
    const next: typeof errors = {}
    if (!form.name.trim()) next.name = 'Enter the name'
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) next.email = 'Enter a valid email'
    if (!editing) {
      if (form.password.length < 8) next.password = 'At least 8 characters'
      else if (form.password !== form.passwordConfirmation) next.passwordConfirmation = 'Passwords do not match'
    }
    setErrors(next)
    if (Object.keys(next).length) return

    setBusy(true)
    try {
      const input = { name: form.name.trim(), email: form.email.trim(), isActive: form.isActive, roles: [form.role] }
      if (editing) {
        await tradersUserService.update(editing.id, input)
        toast.success('User updated')
      } else {
        await tradersUserService.create({ ...input, password: form.password, passwordConfirmation: form.passwordConfirmation })
        toast.success(`${input.name} can now sign in to Bhuiyan Traders`)
      }
      close()
      await load()
    } catch (e) {
      toast.error('Could not save', { description: message(e) })
    } finally {
      setBusy(false)
    }
  }

  const act = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn()
      toast.success(done)
      await load()
    } catch (e) {
      toast.error('Could not save', { description: message(e) })
    }
  }

  return (
    <div className="space-y-4">
      {form && (
        <Section title={editing ? 'Edit user' : 'New user'} icon={UserCog} actions={<Button variant="ghost" size="sm" onClick={close}><X />Close</Button>}>
          <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Field label="Name" htmlFor="tu-name" error={errors.name}>
              <Input id="tu-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Email" htmlFor="tu-email" error={errors.email}>
              <Input id="tu-email" type="email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Role" htmlFor="tu-role">
              <Select value={form.role} onValueChange={(role) => setForm({ ...form, role })}>
                <SelectTrigger id="tu-role"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {roles.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            {!editing && (
              <>
                <Field label="Password" htmlFor="tu-pass" error={errors.password} hint="At least 8 characters">
                  <Input id="tu-pass" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                </Field>
                <Field label="Confirm password" htmlFor="tu-pass2" error={errors.passwordConfirmation}>
                  <Input id="tu-pass2" type="password" autoComplete="new-password" value={form.passwordConfirmation} onChange={(e) => setForm({ ...form, passwordConfirmation: e.target.value })} />
                </Field>
              </>
            )}
            <div className="flex items-center gap-2 sm:col-span-2 xl:col-span-3">
              <Switch id="tu-active" checked={form.isActive} onCheckedChange={(isActive) => setForm({ ...form, isActive })} />
              <label htmlFor="tu-active" className="text-[0.8125rem]">Active — can sign in</label>
              <Button type="submit" className="ml-auto" loading={busy}>
                <Save />
                {editing ? 'Save user' : 'Add user'}
              </Button>
            </div>
          </form>
        </Section>
      )}

      <Section
        title="Bhuiyan Traders users"
        description="Accounts that sign in at /bhuiyantraders. Separate from Bhuiyan Industry's users — they cannot open Industry, and Industry accounts cannot open Traders."
        noPadding
        actions={canEdit && !form ? (
          <Button size="sm" onClick={() => { setEditing(null); setErrors({}); setForm(blank) }}>
            <Plus />
            Add user
          </Button>
        ) : undefined}
      >
        {loading ? (
          <p className="p-4 text-[0.8125rem] text-muted-foreground">Loading…</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => {
                const self = me?.id === u.id
                return (
                  <TableRow key={u.id}>
                    <TableCell className="font-medium">{u.name}{self && <span className="ml-1.5 text-2xs text-muted-foreground">(you)</span>}</TableCell>
                    <TableCell className="text-muted-foreground">{u.email}</TableCell>
                    <TableCell>{u.roles.join(', ') || '—'}</TableCell>
                    <TableCell>{u.isActive ? <Badge variant="success">Active</Badge> : <Badge variant="outline">Inactive</Badge>}</TableCell>
                    <TableCell numeric>
                      {canEdit && (
                        <div className="flex items-center justify-end gap-1">
                          <Switch
                            checked={u.isActive}
                            disabled={self}
                            onCheckedChange={() => act(() => tradersUserService.toggleActive(u.id), u.isActive ? `${u.name} deactivated` : `${u.name} activated`)}
                            aria-label={u.isActive ? `Deactivate ${u.name}` : `Activate ${u.name}`}
                          />
                          <Button size="icon-sm" variant="ghost" aria-label={`Reset password for ${u.name}`} title="Reset password" onClick={() => setResetting(u)}>
                            <KeyRound />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Edit ${u.name}`}
                            onClick={() => { setEditing(u); setErrors({}); setForm({ ...blank, name: u.name, email: u.email, role: u.roles[0] ?? 'Staff', isActive: u.isActive }) }}
                          >
                            <Pencil />
                          </Button>
                          <Button size="icon-sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive disabled:opacity-30" disabled={self} aria-label={`Delete ${u.name}`} onClick={() => setRemoving(u)}>
                            <Trash2 />
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </Section>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={removing ? `Delete ${removing.name}?` : ''}
        description="They will no longer be able to sign in to Bhuiyan Traders."
        confirmLabel="Delete user"
        onConfirm={async () => {
          if (removing) await act(() => tradersUserService.remove(removing.id), `${removing.name} deleted`)
        }}
      />
      <ResetPasswordDialog
        open={resetting !== null}
        onOpenChange={(open) => !open && setResetting(null)}
        user={resetting}
        onSubmit={async (password, confirmation) => {
          if (!resetting) return
          await act(() => tradersUserService.resetPassword(resetting.id, password, confirmation), `Password reset for ${resetting.name}`)
          setResetting(null)
        }}
      />
    </div>
  )
}
