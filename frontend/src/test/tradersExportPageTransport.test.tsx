import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Customer, CustomerTransaction, Product, TraderExport, TraderExportItem } from '@/types'

/**
 * Bhuiyan Traders exports page — transportation cost on each invoice.
 *
 * An opened invoice with transport charged shows Product total + Transport
 * cost = Grand total; one without transport is shown exactly as before.
 */

const products: Product[] = [{ id: 'p1', name: '3/4 Size Limestone', code: 'TR-34', unit: 'Ton', active: true, createdAt: '' }]
const customers: Customer[] = [{ id: 'c1', name: 'Karim Builders', openingBalance: 0, active: true, createdAt: '' }]

const state = {
  exports: [] as TraderExport[],
  customers,
  products,
  customerTransactions: [] as CustomerTransaction[],
  accounts: [],
  settings: { feetPerTon: 25, defaultUnit: 'ton', invoicePrefix: 'TRD', pdfFooterNote: '' },
  profile: { name: 'BHUIYAN TRADERS' },
}

vi.mock('@/features/traders/TradersData', () => ({ useTradersData: () => ({ data: state, loading: false, save: vi.fn() }) }))
vi.mock('@/hooks/usePageHeader', () => ({ usePageHeader: () => {} }))
// A viewer: no form, no edit or cancel buttons — only the invoices.
vi.mock('@/hooks/useAuth', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/hooks/useAuth')>()), usePermission: () => false }))
vi.mock('@/features/reports/PrintSheet', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/features/reports/PrintSheet')>()), usePrint: () => ({ print: vi.fn() }) }))

const { default: TradersExportPage } = await import('@/pages/traders/TradersExportPage')

afterEach(cleanup)

/** 3 TON × ৳ 3 = ৳ 9 of products. */
const invoice = (over: Partial<TraderExport>): TraderExport => ({
  id: 'e1', invoiceNo: 'TRD-2026-003', date: '2026-12-02', customerId: 'c1', total: 9, paidAmount: 0, paidAccountId: null, createdAt: '',
  items: [{ id: 'l1', productId: 'p1', unit: 'ton', ton: 3, feet: 75, tonEstimated: false, feetEstimated: true, feetPerTon: 25, rate: 3, lineTotal: 9 } as TraderExportItem],
  ...over,
})

const open = (invoiceNo: string) => {
  render(<MemoryRouter><TradersExportPage /></MemoryRouter>)
  fireEvent.click(screen.getByText(invoiceNo))
  return document.body.textContent ?? ''
}

describe('Traders exports page — transportation cost', () => {
  it('an opened invoice adds its charged transport to the grand total (9 + 4 = 13)', () => {
    state.exports = [invoice({ transportCost: 4, transportCharged: true })]
    const page = open('TRD-2026-003')

    expect(page).toMatch(/Product total\s*৳ 9/)
    expect(page).toMatch(/Transport cost\s*\(charged to the customer\)\s*৳ 4/)
    expect(page).toMatch(/Grand total\s*৳ 13/)
  })

  it('without transport the invoice is shown as before', () => {
    state.exports = [invoice({ transportCost: null, transportCharged: false })]
    const page = open('TRD-2026-003')

    expect(page).toMatch(/Invoice total\s*৳ 9/)
    expect(page).not.toMatch(/Grand total/)
  })
})
