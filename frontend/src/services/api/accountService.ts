import type { Account, AccountBalance, AccountKind } from '@/types'
import { http } from './httpClient'
import { mapEntities, mapEntity } from './mappers'

/** Accounts at `base` — '' for Bhuiyan Industry, '/traders' for Bhuiyan Traders. */
export function createAccountService(base = '') {
  return {
    async list(): Promise<Account[]> {
      return mapEntities<Account>(await http.get(`${base}/accounts`))
    },
    async create(name: string, kind: AccountKind): Promise<Account> {
      return mapEntity<Account>(await http.post(`${base}/accounts`, { name, kind }))
    },
    async update(id: string, name: string, kind: AccountKind): Promise<Account> {
      return mapEntity<Account>(await http.put(`${base}/accounts/${id}`, { name, kind }))
    },
    async remove(id: string): Promise<void> {
      await http.delete(`${base}/accounts/${id}`)
    },
    async balance(id: string): Promise<AccountBalance> {
      return mapEntity<AccountBalance>(await http.get(`${base}/accounts/${id}/balance`))
    },
  }
}

export const accountService = createAccountService()
