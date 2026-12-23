import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PrintProvider } from '@/features/reports/PrintSheet'
import { MoneyReceiptsView, type MoneyReceiptsSource } from '@/features/receipts/MoneyReceiptsView'
import { parseTransportInput, receiptGrandTotal, receiptTransport } from '@/features/receipts/receiptTotals'
import type { Account, Customer, TraderMoneyReceipt } from '@/types'

/**
 * Transport cost on Money Receipts (Bhuiyan Traders and Bhuiyan Industry).
 *
 * The customer pays the receipt amount plus the transport cost — the Grand
 * Total. The screen must show all three, send `transport_cost`, and print the
 * Grand Total — in words too — on the receipt. Without the `transportCost`
 * switch the shared screen looks and sends exactly what it did before.
 */

vi.mock('@/hooks/useCompanyProfile', async (original) => {
  const actual = await original<typeof import('@/hooks/useCompanyProfile')>()
  return { ...actual, useCompanyProfile: () => ({ profile: actual.DEFAULT_COMPANY_PROFILE }) }
})

// The page title lives in the app shell, which these tests don't render.
vi.mock('@/hooks/usePageHeader', () => ({ usePageHeader: () => undefined }))

afterEach(cleanup)

// jsdom has no layout; opening a receipt for editing scrolls the form into view.
Element.prototype.scrollIntoView = () => {}

/** Icon buttons carry their label as UI5's accessible name. */
const button = (name: string) => {
  const el = document.querySelector(`[accessible-name="${name}"]`)
  if (!el) throw new Error(`No button named ${name}`)
  return el
}

const customers = [{ id: 'c1', name: 'Karim Builders' } as Customer]
const accounts = [{ id: 'a1', name: 'Traders Cash', kind: 'cash' } as Account]

const receipt = (over: Partial<TraderMoneyReceipt> = {}): TraderMoneyReceipt => ({
  id: 'r1', receiptNo: 'MR-2026-001', date: '2026-12-07', customerId: 'c1', amount: 50000, transportCost: 2000,
  method: 'cash', status: 'pending', createdAt: '', ...over,
})

function setup(opts: { transport: boolean; receipts: TraderMoneyReceipt[]; blankTemplate?: boolean }) {
  const api = {
    createReceipt: vi.fn().mockResolvedValue({}),
    updateReceipt: vi.fn().mockResolvedValue({}),
    postReceipt: vi.fn().mockResolvedValue({}),
    cancelReceipt: vi.fn().mockResolvedValue({}),
    bounceReceipt: vi.fn().mockResolvedValue({}),
    nextReceiptNo: vi.fn().mockResolvedValue('MR-2026-002'),
  }
  const source: MoneyReceiptsSource = {
    loading: false,
    data: { customers, accounts, moneyReceipts: opts.receipts, settings: {} },
    save: async (write) => { await write(); return true },
    api,
    perms: { create: true, edit: true, reverse: true },
    filePrefix: 'test',
    transportCost: opts.transport,
    blankTemplate: opts.blankTemplate,
  }
  const view = render(
    <PrintProvider>
      <MoneyReceiptsView source={source} />
    </PrintProvider>,
  )
  return { api, view }
}

describe('receipt totals', () => {
  it('Grand Total = Receipt Amount + Transport Cost, with no transport as zero', () => {
    expect(receiptGrandTotal({ amount: 50000, transportCost: 2000 })).toBe(52000)
    expect(receiptGrandTotal({ amount: 1000.25, transportCost: 250.5 })).toBe(1250.75)
    expect(receiptGrandTotal({ amount: 7000, transportCost: null })).toBe(7000)
    expect(receiptGrandTotal({ amount: 7000 })).toBe(7000)
    expect(receiptTransport({ transportCost: undefined })).toBe(0)
  })

  it('reads the typed transport cost: blank or zero is none, negatives and text are invalid', () => {
    expect(parseTransportInput('')).toBeNull()
    expect(parseTransportInput('  ')).toBeNull()
    expect(parseTransportInput('0')).toBeNull()
    expect(parseTransportInput('2000')).toBe(2000)
    expect(parseTransportInput('250.505')).toBe(250.51)
    expect(parseTransportInput('-1')).toBeNaN()
    expect(parseTransportInput('abc')).toBeNaN()
  })
})

describe('Money Receipts — transport cost', () => {
  it('shows the field and a live Receipt Amount / Transport / Grand Total breakdown', () => {
    setup({ transport: true, receipts: [] })

    const amount = document.getElementById('mr-amount') as HTMLInputElement
    const transport = document.getElementById('mr-transport') as HTMLInputElement
    expect(transport).not.toBeNull()
    fireEvent.change(amount, { target: { value: '50000' } })
    fireEvent.change(transport, { target: { value: '2000' } })

    expect(screen.getByText('Transport Cost (৳)')).toBeTruthy()
    expect(screen.getByText('Grand total')).toBeTruthy()
    expect(screen.getByText('৳ 52,000')).toBeTruthy()
    expect(screen.getByText('৳ 2,000')).toBeTruthy()
    expect(screen.getByText(/Record receipt — ৳ 52,000/)).toBeTruthy()
  })

  it('lists Amount, Transport and Grand Total in the register and the summary', () => {
    setup({ transport: true, receipts: [receipt(), receipt({ id: 'r2', receiptNo: 'MR-2026-002', amount: 7000, transportCost: null, status: 'posted', postedAccountId: 'a1' })] })

    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(expect.arrayContaining(['Amount', 'Transport', 'Grand total']))
    expect(screen.getAllByText('৳ 52,000').length).toBeGreaterThan(0)
    // A receipt saved without transport: "—" and the amount as its Grand Total.
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    // Received = 52,000 + 7,000 Grand Totals.
    expect(screen.getByText('৳ 59,000')).toBeTruthy()
    expect(screen.getByText(/incl\. ৳ 2,000 transport/)).toBeTruthy()
  })

  it('edits prefill the transport cost and send the change, clearing it as null', async () => {
    const { api } = setup({ transport: true, receipts: [receipt()] })

    fireEvent.click(button('Edit receipt MR-2026-001'))
    const transport = document.getElementById('mr-transport') as HTMLInputElement
    expect(transport.value).toBe('2000')

    fireEvent.change(transport, { target: { value: '2500.5' } })
    await act(async () => { fireEvent.click(screen.getByText('Save receipt')) })
    await waitFor(() => expect(api.updateReceipt).toHaveBeenCalledTimes(1))
    expect(api.updateReceipt.mock.calls[0][1]).toMatchObject({ amount: 50000, transport_cost: 2500.5 })

    fireEvent.click(button('Edit receipt MR-2026-001'))
    fireEvent.change(document.getElementById('mr-transport') as HTMLInputElement, { target: { value: '' } })
    await act(async () => { fireEvent.click(screen.getByText('Save receipt')) })
    await waitFor(() => expect(api.updateReceipt).toHaveBeenCalledTimes(2))
    expect(api.updateReceipt.mock.calls[1][1]).toMatchObject({ transport_cost: null })
  })

  it('refuses a negative transport cost', async () => {
    const { api } = setup({ transport: true, receipts: [receipt()] })

    fireEvent.click(button('Edit receipt MR-2026-001'))
    fireEvent.change(document.getElementById('mr-transport') as HTMLInputElement, { target: { value: '-5' } })
    await act(async () => { fireEvent.click(screen.getByText('Save receipt')) })
    expect(screen.getByText('Enter a transport cost of 0 or more')).toBeTruthy()
    expect(api.updateReceipt).not.toHaveBeenCalled()
  })

  it('prints the receipt with both lines, the Grand Total and the Grand Total in words', () => {
    const { view } = setup({ transport: true, receipts: [receipt()] })

    act(() => { fireEvent.click(button('Print receipt MR-2026-001')) })
    const text = view.container.querySelector('.print-sheet')?.textContent ?? ''
    expect(text).toContain('Receipt amount')
    expect(text).toContain('৳ 50,000')
    expect(text).toContain('Transport cost')
    expect(text).toContain('৳ 2,000')
    expect(text).toContain('Grand total')
    expect(text).toContain('৳ 52,000')
    expect(text).toContain('Fifty-Two Thousand Taka Only')
  })

  it('posts the Grand Total — the confirmation shows it', () => {
    setup({ transport: true, receipts: [receipt()] })

    fireEvent.click(screen.getAllByText('Post to Cash/Bank')[0])
    const field = document.getElementById('mr-post-amount') as HTMLInputElement
    expect(field.value).toBe('৳ 52,000')
    expect(screen.getByText('৳ 50,000 + ৳ 2,000 transport')).toBeTruthy()
  })
})

describe('Money Receipts without the transport switch — unchanged', () => {
  it('has no transport field or columns and never sends transport_cost', async () => {
    const { api, view } = setup({ transport: false, receipts: [receipt({ transportCost: null })] })

    expect(document.getElementById('mr-transport')).toBeNull()
    expect(screen.queryByText('Transport Cost (৳)')).toBeNull()
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).not.toContain('Transport')
    expect(headers).not.toContain('Grand total')

    fireEvent.click(button('Edit receipt MR-2026-001'))
    await act(async () => { fireEvent.click(screen.getByText('Save receipt')) })
    await waitFor(() => expect(api.updateReceipt).toHaveBeenCalledTimes(1))
    expect(api.updateReceipt.mock.calls[0][1]).not.toHaveProperty('transport_cost')

    act(() => { fireEvent.click(button('Print receipt MR-2026-001')) })
    const text = view.container.querySelector('.print-sheet')?.textContent ?? ''
    expect(text).toContain('Amount received: ৳ 50,000')
    expect(text).not.toContain('Transport')
    expect(text).toContain('Fifty Thousand Taka Only')
  })

  // Both businesses now run with the switch off. A receipt saved earlier with
  // transport keeps it: the register still adds up, an edit never touches it.
  it('a receipt saved earlier with transport: register adds up, edit keeps it, no field offered', async () => {
    const { api, view } = setup({ transport: false, receipts: [receipt(), receipt({ id: 'r2', receiptNo: 'MR-2026-002', amount: 7000, transportCost: null })] })

    expect(document.getElementById('mr-transport')).toBeNull()
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(expect.arrayContaining(['Amount', 'Transport', 'Grand total']))
    // Received (and pending deposit) = 52,000 + 7,000 — what posting puts in Cash/Bank.
    expect(screen.getAllByText('৳ 59,000').length).toBeGreaterThan(0)

    fireEvent.click(button('Edit receipt MR-2026-001'))
    expect(document.getElementById('mr-transport')).toBeNull()
    expect(screen.getByText(/saved earlier with a transport cost of ৳ 2,000/)).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByText('Save receipt')) })
    await waitFor(() => expect(api.updateReceipt).toHaveBeenCalledTimes(1))
    expect(api.updateReceipt.mock.calls[0][1]).not.toHaveProperty('transport_cost')

    act(() => { fireEvent.click(button('Print receipt MR-2026-001')) })
    const text = view.container.querySelector('.print-sheet')?.textContent ?? ''
    expect(text).toContain('Grand total')
    expect(text).toContain('৳ 52,000')
  })

  it('with no earlier transport anywhere, the register has no transport columns', () => {
    setup({ transport: false, receipts: [receipt({ transportCost: null }), receipt({ id: 'r2', receiptNo: 'MR-2026-002', transportCost: 0 })] })
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).not.toContain('Transport')
    expect(headers).not.toContain('Grand total')
    expect(screen.queryByText(/transport/i)).toBeNull()
  })
})

describe('Money Receipts — blank receipt template', () => {
  it('is offered when the screen turns it on (both businesses do) and hidden otherwise', () => {
    setup({ transport: true, receipts: [], blankTemplate: true })
    expect(screen.getByText('Blank receipt template')).toBeTruthy()
    cleanup()

    setup({ transport: true, receipts: [] })
    expect(screen.queryByText('Blank receipt template')).toBeNull()
  })
})

describe('Money Receipts — cheque details are optional (Traders and Industry)', () => {
  it('saves a cheque receipt with no bank, cheque number or cheque date', async () => {
    const { api } = setup({ transport: true, receipts: [receipt({ method: 'cheque', bankName: null, chequeNo: null, chequeDate: null })] })

    fireEvent.click(button('Edit receipt MR-2026-001'))
    expect(screen.getByText('Bank name (optional)')).toBeTruthy()
    expect(screen.getByText('Cheque number (optional)')).toBeTruthy()
    expect(screen.getByText('Cheque date (optional)')).toBeTruthy()
    // Not pre-filled: no date is recorded that nobody entered.
    expect((document.getElementById('mr-cheque-date') as HTMLElement).getAttribute('value') ?? '').toBe('')

    await act(async () => { fireEvent.click(screen.getByText('Save receipt')) })
    expect(api.updateReceipt).toHaveBeenCalledWith('r1', expect.objectContaining({ method: 'cheque', bank_name: null, cheque_no: null, cheque_date: null }))
  })

  it('keeps the details that are given and clears the ones emptied', async () => {
    const { api } = setup({ transport: false, receipts: [receipt({ method: 'cheque', bankName: 'Eastern Bank', chequeNo: 'CHQ-9', chequeDate: '2026-12-07' })] })

    fireEvent.click(button('Edit receipt MR-2026-001'))
    fireEvent.change(document.getElementById('mr-cheque') as HTMLInputElement, { target: { value: '  ' } })
    await act(async () => { fireEvent.click(screen.getByText('Save receipt')) })
    expect(api.updateReceipt).toHaveBeenCalledWith('r1', expect.objectContaining({ bank_name: 'Eastern Bank', cheque_no: null, cheque_date: '2026-12-07' }))
  })

  it('shows a dash in the register when the cheque number was not given', () => {
    setup({ transport: false, receipts: [receipt({ method: 'cheque', bankName: null, chequeNo: null, chequeDate: null })] })
    expect(document.querySelector('[accessible-name="Mark cheque of receipt MR-2026-001 bounced"]')).not.toBeNull()
  })
})
