import { useState } from 'react'
import { Banknote, Landmark, Lock, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Section } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/misc'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import type { Account, AccountKind, Transaction } from '@/types'
import { balanceOf } from '@/utils/ledger'
import { formatCurrency } from '@/utils/format'
import { newestFirst, now, uid } from '@/utils/id'
import { cn } from '@/utils/cn'

/**
 * Cash and bank accounts — add, rename, remove.
 *
 * Moved out of the Settings page so both companies' books share one panel:
 * Settings passes Bhuiyan Industry's accounts, the Bhuiyan Traders page
 * passes Traders' own. The panel only edits the list it is given; the caller
 * decides where the change is saved.
 */
export function AccountsPanel({
  accounts,
  transactions,
  onChange,
  title = 'Cash and bank accounts',
  description = 'Every ledger entry is recorded against one of these.',
}: {
  accounts: Account[]
  transactions: Transaction[]
  /** Receives the whole new list (added, renamed or removed account) — the caller persists the difference. */
  onChange: (next: Account[]) => unknown
  title?: string
  description?: string
}) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<AccountKind>('bank')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [pending, setPending] = useState<{ account: Account; used: number } | null>(null)

  const usageOf = (accountId: string) =>
    transactions.filter((t) => t.accountId === accountId).length

  const add = (event: React.FormEvent) => {
    event.preventDefault()

    const trimmed = name.trim()
    if (!trimmed) {
      toast.error('Give the account a name')
      return
    }

    if (accounts.some((a) => a.name.toLowerCase() === trimmed.toLowerCase())) {
      toast.error('That account already exists')
      return
    }

    onChange([
      ...accounts,
      { id: uid(), name: trimmed, kind, system: false, createdAt: now() },
    ])

    setName('')
    toast.success(`${trimmed} added`)
  }

  // Renaming is safe precisely because transactions reference the account by
  // id, not by name — so every past entry follows the new name automatically.
  const rename = (account: Account) => {
    const trimmed = editName.trim()

    if (!trimmed) {
      toast.error('The account needs a name')
      return
    }

    if (
      accounts.some(
        (a) => a.id !== account.id && a.name.toLowerCase() === trimmed.toLowerCase(),
      )
    ) {
      toast.error('Another account already has that name')
      return
    }

    onChange(
      accounts.map((a) => (a.id === account.id ? { ...a, name: trimmed } : a)),
    )

    setEditingId(null)
    toast.success('Account renamed', {
      description: 'Every entry against it now shows the new name.',
    })
  }

  const remove = (account: Account) => {
    onChange(
      accounts.filter((a) => a.id !== account.id),
    )
    setPending(null)
    toast.success(`${account.name} removed`)
  }

  return (
    <Section title={title} description={description}>
      <ul className="mb-4 space-y-2">
        {newestFirst(accounts).map((account) => {
          const used = usageOf(account.id)
          const balance = balanceOf(transactions, account.id)
          const editing = editingId === account.id

          return (
            <li
              key={account.id}
              className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-secondary/40 px-3 py-2.5"
            >
              <span
                className={cn(
                  'grid h-8 w-8 shrink-0 place-items-center rounded-lg',
                  account.kind === 'cash'
                    ? 'bg-primary-50 text-primary-700'
                    : 'bg-brass-50 text-brass-600',
                )}
              >
                {account.kind === 'cash' ? (
                  <Banknote className="h-4 w-4" aria-hidden />
                ) : (
                  <Landmark className="h-4 w-4" aria-hidden />
                )}
              </span>

              <div className="min-w-0 flex-1">
                {editing ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                      className="h-8 max-w-[14rem]"
                      aria-label={`Rename ${account.name}`}
                      autoFocus
                    />
                    <Button size="sm" variant="success" onClick={() => rename(account)}>
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <>
                    <p className="flex flex-wrap items-center gap-2 text-[0.8125rem] font-semibold">
                      {account.name}
                      {account.system && (
                        <Badge variant="primary">
                          <Lock className="h-2.5 w-2.5" aria-hidden />
                          Protected
                        </Badge>
                      )}
                    </p>
                    <p className="mt-0.5 text-2xs text-muted-foreground">
                      {used === 0 ? 'No entries yet' : `${used} entries`} · balance{' '}
                      <span
                        className={cn(
                          'font-mono tabular font-medium',
                          balance < 0 ? 'text-destructive' : 'text-foreground',
                        )}
                      >
                        {formatCurrency(balance)}
                      </span>
                    </p>
                  </>
                )}
              </div>

              {!editing && (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setEditingId(account.id)
                      setEditName(account.name)
                    }}
                    aria-label={`Rename ${account.name}`}
                  >
                    <Pencil />
                  </Button>

                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive disabled:opacity-30"
                    disabled={account.system}
                    onClick={() => setPending({ account, used })}
                    aria-label={
                      account.system
                        ? `${account.name} cannot be removed`
                        : `Remove ${account.name}`
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <form onSubmit={add} className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
        <div className="min-w-[10rem] flex-1">
          <label
            htmlFor="new-account"
            className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground"
          >
            New account
          </label>
          <Input
            id="new-account"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Mercantile Bank"
          />
        </div>

        <div className="w-32">
          <label
            htmlFor="new-account-kind"
            className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground"
          >
            Type
          </label>
          <Select value={kind} onValueChange={(value) => setKind(value as AccountKind)}>
            <SelectTrigger id="new-account-kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="bank">Bank</SelectItem>
              <SelectItem value="cash">Cash</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Button type="submit">Add account</Button>
      </form>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={pending ? `Remove ${pending.account.name}?` : ''}
        description={
          pending?.used
            ? `This account has ${pending.used} entries against it. Those entries are kept and will still show the account name, but the account will no longer appear when recording new ones.`
            : 'This account has no entries against it, so nothing is lost.'
        }
        confirmLabel="Remove account"
        onConfirm={() => pending && remove(pending.account)}
      />
    </Section>
  )
}
