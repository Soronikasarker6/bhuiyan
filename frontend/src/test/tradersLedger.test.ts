import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Account, Category, Transaction } from '@/types'

/**
 * The frontend half of Bhuiyan Traders' separation: every Traders write goes
 * to /traders/... (where the backend scopes it to Traders' books), every
 * Industry write still goes to the original paths, and the shared sync
 * helpers only ever talk to the service they are given.
 */

const calls: Array<{ method: string; path: string; body?: unknown }> = []
vi.mock('@/services/api/httpClient', () => {
  const record = (method: string) => (path: string, body?: unknown) => {
    calls.push({ method, path, body })
    return Promise.resolve(method === 'get' ? { accounts: [], categories: [], transactions: [] } : {})
  }
  return { http: { get: record('get'), post: record('post'), put: record('put'), patch: record('patch'), delete: record('delete') } }
})

const { ledgerService } = await import('@/services/api/ledgerService')
const { accountService } = await import('@/services/api/accountService')
const { tradersLedgerService, tradersAccountService, fetchTradersLedgerData } = await import('@/services/api/tradersLedgerService')
const { syncAccounts, syncTransactions } = await import('@/services/api/sync')
const { navigation, groupContaining, navigationSegments, activePath, tradersNavigation, tradersNavigationSegments } = await import('@/router/navigation')
const { SHELLS } = await import('@/layouts/shell')

const categories: Category[] = [
  { id: 'c-in', name: 'Sales receipt', direction: 'in', createdAt: '' },
  { id: 'c-out', name: 'Rent', direction: 'out', createdAt: '' },
] as Category[]

const entry = (over: Partial<Transaction>): Transaction => ({
  id: 'n1', date: '2026-12-04', details: 'x', accountId: 'a1', direction: 'in', category: 'Sales receipt', amount: 100, createdAt: '', ...over,
})

beforeEach(() => {
  calls.length = 0
})

describe('service paths', () => {
  it('sends every Traders ledger call to /traders/...', async () => {
    await tradersLedgerService.createTransaction({ date: '2026-12-04', accountId: 'a1', direction: 'in', categoryId: 'c-in', amount: 1 })
    await tradersLedgerService.transfer({ date: '2026-12-04', fromAccountId: 'a1', toAccountId: 'a2', amount: 1 })
    await tradersLedgerService.updateTransaction('7', { date: '2026-12-04', accountId: 'a1', direction: 'in', categoryId: 'c-in', amount: 1 })
    await tradersLedgerService.removeTransaction('7', 'why')
    await tradersLedgerService.restoreTransaction('7')
    await tradersAccountService.create('Traders Bank', 'bank')
    await tradersAccountService.update('3', 'Renamed', 'bank')
    await tradersAccountService.remove('3')
    await fetchTradersLedgerData()

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'post /traders/transactions',
      'post /traders/transactions/transfer',
      'put /traders/transactions/7',
      'delete /traders/transactions/7',
      'post /traders/transactions/7/restore',
      'post /traders/accounts',
      'put /traders/accounts/3',
      'delete /traders/accounts/3',
      'get /traders/ledger-data',
    ])
  })

  it("leaves Bhuiyan Industry's paths exactly as they were", async () => {
    await ledgerService.createTransaction({ date: '2026-12-04', accountId: 'a1', direction: 'in', categoryId: 'c-in', amount: 1 })
    await ledgerService.transfer({ date: '2026-12-04', fromAccountId: 'a1', toAccountId: 'a2', amount: 1 })
    await ledgerService.updateTransaction('7', { date: '2026-12-04', accountId: 'a1', direction: 'in', categoryId: 'c-in', amount: 1 })
    await ledgerService.removeTransaction('7')
    await ledgerService.setCompanyCostSelection('2026-12', 'c-out', true)
    await ledgerService.closeMonth('2026-11').catch(() => undefined)
    await accountService.create('UCB', 'bank')

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'post /transactions',
      'post /transactions/transfer',
      'put /transactions/7',
      'delete /transactions/7',
      'patch /company-cost-selections',
      'post /ledger-closings',
      'post /accounts',
    ])
  })
})

describe('shared sync helpers', () => {
  it('writes a new entry and a transfer through the Traders service only', async () => {
    const existing = [entry({ id: 'old' })]
    const transfer = [
      entry({ id: 't-out', transferId: 'tr1', direction: 'out', accountId: 'a1', category: 'Transfer', amount: 40 }),
      entry({ id: 't-in', transferId: 'tr1', direction: 'in', accountId: 'a2', category: 'Transfer', amount: 40 }),
    ]
    await syncTransactions(existing, [entry({ id: 'new', direction: 'out', category: 'Rent', amount: 25 }), ...transfer, ...existing], categories, tradersLedgerService)

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['post /traders/transactions/transfer', 'post /traders/transactions'])
    expect(calls[1]!.body).toMatchObject({ category_id: 'c-out', direction: 'out', amount: 25 })
  })

  it('defaults to the Industry service, as before', async () => {
    await syncTransactions([], [entry({ id: 'new' })], categories)
    expect(calls.map((c) => c.path)).toEqual(['/transactions'])
  })

  it('refuses an unknown category instead of guessing', async () => {
    await expect(syncTransactions([], [entry({ category: 'Nope' })], categories, tradersLedgerService)).rejects.toThrow(/Unknown category/)
    expect(calls).toEqual([])
  })

  it('adds, renames and removes Traders accounts through /traders/accounts', async () => {
    const a: Account[] = [
      { id: '1', name: 'Cash', kind: 'cash', system: true, createdAt: '' },
      { id: '2', name: 'Old Bank', kind: 'bank', system: false, createdAt: '' },
    ]
    await syncAccounts(a, [{ ...a[0]! }, { ...a[1]!, name: 'Renamed Bank' }, { id: 'new', name: 'DBBL', kind: 'bank', system: false, createdAt: '' }], tradersAccountService)
    await syncAccounts(a, [a[0]!], tradersAccountService)

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['post /traders/accounts', 'put /traders/accounts/2', 'delete /traders/accounts/2'])
  })
})

describe('navigation', () => {
  it("is not in Bhuiyan Industry's sidebar at all", () => {
    expect(navigation.some((i) => i.path === '/bhuiyantraders')).toBe(false)
    expect(groupContaining('/bhuiyantraders')).toBeNull()
    expect(navigationSegments.some((s) => s.type === 'group' && s.name === 'Bhuiyan Traders')).toBe(false)
  })

  it("has its own seven-section sidebar, used only in Traders' frame", () => {
    expect(SHELLS.traders.title).toBe('BHUIYAN TRADERS')
    expect(tradersNavigation.map((i) => i.label)).toEqual(['Dashboard', 'Import', 'Export', 'Customers', 'Products', 'Money Receipts', 'Cash & Bank Ledger', 'Reports', 'Settings', 'Audit History'])
    expect(tradersNavigation.every((i) => i.path.startsWith('/bhuiyantraders'))).toBe(true)
    // Every Traders page is gated by a Traders permission, never an Industry one.
    expect(tradersNavigation.every((i) => String(i.permission).startsWith('TRADERS_'))).toBe(true)
    expect(activePath('/bhuiyantraders/export', tradersNavigation)).toBe('/bhuiyantraders/export')
    expect(activePath('/bhuiyantraders/dashboard', tradersNavigation)).toBe('/bhuiyantraders/dashboard')
    // Traders' own Audit History, gated on its own Admin-only permission — never Industry's AUDIT_VIEW.
    const audit = tradersNavigation.find((i) => i.label === 'Audit History')
    expect(audit?.path).toBe('/bhuiyantraders/settings/audit-history')
    expect(audit?.permission).toBe('TRADERS_AUDIT_VIEW')
    // One Administration heading holding both Settings and Audit History.
    const admin = tradersNavigationSegments.filter((s) => s.type === 'group' && s.name === 'Administration')
    expect(admin).toHaveLength(1)
    expect(admin[0]?.type === 'group' ? admin[0].items.map((i) => i.label) : []).toEqual(['Settings', 'Audit History'])
    expect(activePath('/bhuiyantraders/settings/audit-history', tradersNavigation)).toBe('/bhuiyantraders/settings/audit-history')
    // Industry's frame is unchanged.
    expect(SHELLS.industry.segments).toBe(navigationSegments)
  })
})
