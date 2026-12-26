import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ExportForm } from '@/features/traders/ExportForm'
import type { Account, Customer, Product, TraderExport } from '@/types'

/**
 * Bhuiyan Traders export form — transportation cost.
 *
 * Charged to the customer as its own ledger entry: the form shows Product
 * total + Transportation cost = Grand total, and "Paid now" may cover the
 * grand total but not more. An invoice saved before transportation was
 * charged is charged when it is saved again.
 */

afterEach(cleanup)

// jsdom has no layout; opening an invoice for correction scrolls the form into view.
Element.prototype.scrollIntoView = () => {}

const products: Product[] = [{ id: 'p1', name: '3/4 Size Limestone', code: 'TR-34', unit: 'Ton', active: true, createdAt: '' }]
const customers: Customer[] = [{ id: 'c1', name: 'Karim Builders', openingBalance: 0, active: true, createdAt: '' }]
const accounts = [{ id: 'a1', name: 'Traders Cash', kind: 'cash' } as Account]

/** 3 TON × ৳3 = ৳9 of products. */
const invoice = (over: Partial<TraderExport> = {}): TraderExport => ({
  id: 'e1', invoiceNo: 'TRD-2026-003', date: '2026-12-02', customerId: 'c1', total: 9, transportCost: 4, transportCharged: true,
  paidAmount: 0, paidAccountId: null, createdAt: '',
  items: [{ id: 'l1', productId: 'p1', unit: 'ton', ton: 3, feet: 75, tonEstimated: false, feetEstimated: true, feetPerTon: 25, rate: 3, lineTotal: 9 }],
  ...over,
})

function setup(editing: TraderExport | null) {
  const onSubmit = vi.fn().mockResolvedValue(true)
  render(
    <MemoryRouter>
      <ExportForm open editing={editing} invoiceNo="TRD-2026-004" customers={customers} products={products} accounts={accounts} feetPerTon={25} defaultUnit="ton" onSubmit={onSubmit} onCancelEdit={() => {}} />
    </MemoryRouter>,
  )
  return { onSubmit }
}

const paidInput = () => document.getElementById('exp-paid') as HTMLInputElement
const transportInput = () => document.getElementById('exp-transport') as HTMLInputElement
const save = async () => { await act(async () => { fireEvent.click(screen.getByText('Save correction')) }) }

describe('Export form — transportation cost', () => {
  it('shows products + transport = grand total (9 + 4 = 13), live as the cost changes', () => {
    setup(invoice())

    expect(screen.getByLabelText('Grand total').textContent).toBe('৳ 13')
    expect(screen.getByText(/Charged to the customer as a separate ledger entry/)).toBeTruthy()

    fireEvent.change(transportInput(), { target: { value: '6' } })
    expect(screen.getByLabelText('Grand total').textContent).toBe('৳ 15')

    // Cleared: back to the plain invoice total, exactly as before.
    fireEvent.change(transportInput(), { target: { value: '' } })
    expect(screen.queryByLabelText('Grand total')).toBeNull()
    expect(screen.getByLabelText('Invoice total').textContent).toBe('৳ 9')
  })

  it('lets "Paid now" cover the grand total, refuses more, and shows what is added to the due', async () => {
    const { onSubmit } = setup(invoice({ paidAmount: 13, paidAccountId: 'a1' }))

    fireEvent.change(paidInput(), { target: { value: '5' } })
    expect(screen.getByText('Added to due: ৳ 8')).toBeTruthy()

    fireEvent.change(paidInput(), { target: { value: '13.01' } })
    await save()
    expect(screen.getByText('Paid now cannot be more than the grand total (products + transport)')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.change(paidInput(), { target: { value: '13' } })
    await save()
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ transport_cost: 4, paid_amount: 13, paid_account_id: 'a1' })
  })

  it('without transport, "Paid now" is limited by the invoice total as before', async () => {
    const { onSubmit } = setup(invoice({ transportCost: null, transportCharged: false }))

    fireEvent.change(paidInput(), { target: { value: '10' } })
    await save()
    expect(screen.getByText('Paid now cannot be more than the invoice total')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('an invoice saved before transport was charged is charged when saved again', async () => {
    const { onSubmit } = setup(invoice({ transportCharged: false, paidAccountId: 'a1' }))

    expect(screen.getByLabelText('Grand total').textContent).toBe('৳ 13')
    fireEvent.change(paidInput(), { target: { value: '13' } })
    await save()
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ transport_cost: 4, paid_amount: 13 })
  })

  it('a new export shows the grand total on the record button', () => {
    setup(null)
    fireEvent.change(transportInput(), { target: { value: '4' } })
    expect(screen.getByText('Record export — ৳ 4')).toBeTruthy()
  })
})
