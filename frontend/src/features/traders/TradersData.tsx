import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { Account, ID, Transaction } from '@/types'
import type { PaymentInput, PaymentUpdateInput, TransactionUpdateInput, TransferUpdateInput } from '@/hooks/useAppData'
import type { LedgerSource } from '@/features/ledger/CashBankLedger'
import { syncAccounts, syncTransactions } from '@/services/api/sync'
import { tradersAccountService, tradersLedgerService } from '@/services/api/tradersLedgerService'
import { tradersService, type TradersData } from '@/services/api/tradersService'

/**
 * Bhuiyan Traders' books for every Traders page — one bootstrap from
 * /traders/bootstrap, shared through context, re-fetched after each change so
 * screens always show what the server saved.
 *
 * Deliberately separate from `useAppData` (Bhuiyan Industry's data): nothing
 * here reads or writes Industry's app data, and Industry never sees this.
 */

const EMPTY: TradersData = {
  profile: { name: 'BHUIYAN TRADERS', tagline: '', ownerName: '', designation: '', phone: '', email: '', address: '', website: '', logoUrl: null },
  settings: { feetPerTon: 25, invoicePrefix: 'TRD', defaultUnit: 'feet', pdfFooterNote: '' },
  accounts: [],
  categories: [],
  transactions: [],
  products: [],
  customers: [],
  customerTransactions: [],
  imports: [],
  exports: [],
  moneyReceipts: [],
  stock: { products: [], unassigned: { ton: 0, feet: 0, count: 0 } },
}

function errorMessage(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined
}

interface TradersContextValue {
  data: TradersData
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  /**
   * Runs a write, then re-fetches. Resolves true on success; on failure shows
   * the server's message (validation included) and resolves false — callers
   * keep their form open instead of losing what was typed.
   */
  save: (write: () => Promise<unknown>, success?: string) => Promise<boolean>
}

const TradersContext = createContext<TradersContextValue | null>(null)

export function TradersDataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<TradersData>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setData(await tradersService.bootstrap())
      setError(null)
    } catch (e) {
      setError(errorMessage(e) ?? 'Could not load Bhuiyan Traders.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const save = useCallback(
    async (write: () => Promise<unknown>, success?: string) => {
      try {
        await write()
        await refresh()
        if (success) toast.success(success)
        return true
      } catch (e) {
        toast.error('Could not save', { description: errorMessage(e) })
        await refresh()
        return false
      }
    },
    [refresh],
  )

  const value = useMemo(() => ({ data, loading, error, refresh, save }), [data, loading, error, refresh, save])
  return <TradersContext.Provider value={value}>{children}</TradersContext.Provider>
}

export function useTradersData(): TradersContextValue {
  const value = useContext(TradersContext)
  if (!value) throw new Error('useTradersData must be used inside TradersDataProvider')
  return value
}

/**
 * Traders' books as a LedgerSource, so the shared CashBankLedger (the same
 * component as Industry's ledger) shows and edits Traders' entries — including
 * Traders customers' payments against their export dues.
 */
export function useTradersLedgerSource(): LedgerSource & { updateAccounts: (next: Account[]) => Promise<boolean> } {
  const { data, loading, error, refresh, save } = useTradersData()
  const dataRef = useRef(data)
  dataRef.current = data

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
            customerId: input.customerId,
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

  const recordPayment = useCallback(
    async (input: PaymentInput) => {
      const raw = (await tradersService.recordPayment(input.customerId, input)) as { reference?: string } | null
      await refresh()
      return { reference: raw?.reference ?? 'Payment' }
    },
    [refresh],
  )

  const updatePayment = useCallback(
    async (transactionId: ID, input: PaymentUpdateInput) => {
      const existing = dataRef.current.customerTransactions.find((t) => t.id === transactionId)
      if (!existing) return
      try {
        await tradersService.updatePayment(existing.customerId, transactionId, {
          ...input,
          expectedUpdatedAt: (existing as { updatedAt?: string }).updatedAt,
        })
        await refresh()
      } catch (e) {
        throw new Error(errorMessage(e) ?? 'Could not update the payment.')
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
      customers: data.customers,
      customerTransactions: data.customerTransactions,
      createEntries,
      updateTransaction,
      voidTransaction,
      recordPayment,
      updatePayment,
      updateAccounts,
    }),
    [loading, error, data, createEntries, updateTransaction, voidTransaction, recordPayment, updatePayment, updateAccounts],
  )
}
