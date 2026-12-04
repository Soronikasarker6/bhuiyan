import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Account, ID, Transaction } from '@/types'
import type { TransactionUpdateInput, TransferUpdateInput } from '@/hooks/useAppData'
import type { LedgerSource } from '@/features/ledger/CashBankLedger'
import { syncAccounts, syncTransactions } from '@/services/api/sync'
import {
  fetchTradersLedgerData,
  tradersAccountService,
  tradersLedgerService,
  type TradersLedgerData,
} from '@/services/api/tradersLedgerService'

const EMPTY: TradersLedgerData = { accounts: [], categories: [], transactions: [] }

function errorMessage(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined
}

/**
 * Bhuiyan Traders' books, loaded and saved entirely through /traders.
 *
 * Deliberately separate from `useAppData` (Bhuiyan Industry's data): nothing
 * here reads or writes the app-wide data, and nothing in `useAppData` ever
 * sees a Traders row. Writes go through the same sync helpers Industry uses,
 * pointed at the Traders services, then re-fetch — so the register always
 * shows what the server actually saved, just like the Industry ledger.
 */
export function useTradersLedger(): LedgerSource & {
  updateAccounts: (next: Account[]) => Promise<boolean>
  refresh: () => Promise<void>
} {
  const [data, setData] = useState<TradersLedgerData>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const dataRef = useRef(data)
  dataRef.current = data

  const refresh = useCallback(async () => {
    try {
      setData(await fetchTradersLedgerData())
      setError(null)
    } catch (e) {
      setError(errorMessage(e) ?? 'Could not load the Bhuiyan Traders ledger.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  /** Mirrors `useAppData().update`: resolves false (having reported the error) rather than rejecting. */
  const save = useCallback(
    async (write: () => Promise<unknown>) => {
      try {
        await write()
        await refresh()
        return true
      } catch (e) {
        toast.error('Could not save', { description: errorMessage(e) })
        await refresh()
        return false
      }
    },
    [refresh],
  )

  const createEntries = useCallback(
    (entries: Transaction[]) => {
      const current = dataRef.current
      return save(() =>
        syncTransactions(current.transactions, [...entries, ...current.transactions], current.categories, tradersLedgerService),
      )
    },
    [save],
  )

  const updateAccounts = useCallback(
    (next: Account[]) => save(() => syncAccounts(dataRef.current.accounts, next, tradersAccountService)),
    [save],
  )

  /** Same rules as the Industry ledger's edit: a transfer moves both legs; a category goes by name → id. */
  const updateTransaction = useCallback(
    async (id: ID, input: TransactionUpdateInput | TransferUpdateInput) => {
      const current = dataRef.current
      const existing = current.transactions.find((t) => t.id === id)
      if (!existing) return

      try {
        if ('fromAccountId' in input) {
          await tradersLedgerService.updateTransfer(id, { ...input, expectedUpdatedAt: existing.updatedAt })
        } else {
          const category =
            current.categories.find((c) => c.name === input.category && c.direction === input.direction) ??
            current.categories.find((c) => c.name === input.category)
          if (!category) throw new Error(`Unknown category "${input.category}"`)

          await tradersLedgerService.updateTransaction(id, {
            date: input.date,
            details: input.details,
            accountId: input.accountId,
            direction: input.direction,
            categoryId: category.id,
            amount: input.amount,
            reason: input.reason,
            expectedUpdatedAt: existing.updatedAt,
          })
        }
        await refresh()
      } catch (e) {
        throw new Error(errorMessage(e) ?? 'Could not update the entry.')
      }
    },
    [refresh],
  )

  /** Both transfer legs share one void on the backend, so only the first id is sent. */
  const voidTransaction = useCallback(
    async (ids: ID[], reason?: string) => {
      if (ids.length === 0) return
      try {
        await tradersLedgerService.removeTransaction(ids[0]!, reason)
        await refresh()
      } catch (e) {
        throw new Error(errorMessage(e) ?? 'Could not remove the entry.')
      }
    },
    [refresh],
  )

  return useMemo(
    () => ({
      loading,
      error,
      accounts: data.accounts,
      categories: data.categories,
      transactions: data.transactions,
      // Customers and their receivables are Bhuiyan Industry's — the Traders
      // ledger records plain receipts and payments only.
      customers: [],
      customerTransactions: [],
      createEntries,
      updateTransaction,
      voidTransaction,
      updateAccounts,
      refresh,
    }),
    [loading, error, data, createEntries, updateTransaction, voidTransaction, updateAccounts, refresh],
  )
}
