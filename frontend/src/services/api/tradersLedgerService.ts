import type { Account, Category, Transaction } from '@/types'
import { http } from './httpClient'
import { createAccountService } from './accountService'
import { createLedgerService } from './ledgerService'
import { mapEntities, mapTransactions } from './mappers'

/**
 * Bhuiyan Traders' separate Cash & Bank Ledger API. The same endpoints as
 * Bhuiyan Industry's ledger under /traders, where the backend scopes every
 * account and transaction to Traders' own books.
 */
export const tradersLedgerService = createLedgerService('/traders')
export const tradersAccountService = createAccountService('/traders')

export interface TradersLedgerData {
  accounts: Account[]
  categories: Category[]
  transactions: Transaction[]
}

/** Traders' accounts and transactions (plus the shared categories) — mapped exactly like /app-data. */
export async function fetchTradersLedgerData(): Promise<TradersLedgerData> {
  const raw = await http.get<Record<string, unknown>>('/traders/ledger-data')
  return {
    accounts: mapEntities(raw.accounts),
    categories: mapEntities(raw.categories),
    transactions: mapTransactions(raw.transactions),
  }
}
