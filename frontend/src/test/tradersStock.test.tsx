import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { StockOverview } from '@/features/traders/StockOverview'
import { StockShortageDialog } from '@/features/traders/StockShortageDialog'
import { OpeningStockPanel } from '@/features/traders/OpeningStockPanel'
import { ImportForm } from '@/features/traders/ImportForm'
import { ApiError } from '@/services/api/httpClient'
import { mapEntity } from '@/services/api/mappers'
import { stockShortageOf } from '@/services/api/tradersService'
import type { Product, TraderFinishedStock, TraderImport, TraderRawMaterial, TraderStock } from '@/types'

/**
 * Bhuiyan Traders stock screens, against the approved rules:
 *  - the Dashboard shows Raw Material Stock and Finished Goods Stock as two
 *    separate sections, TON and Feet apart, with workflows that do not exist
 *    yet (production, consumption, raw sales, wastage) as "Not yet recorded";
 *  - an export refused for lack of stock shows the shortage, and only an
 *    authorized user can override it — with a reason;
 *  - opening stock takes TON and Feet independently.
 */

afterEach(cleanup)

// jsdom has no layout; opening a record for editing scrolls the form into view.
Element.prototype.scrollIntoView = () => {}

/** Icon buttons carry their label as UI5's accessible name. */
const button = (name: string) => {
  const el = document.querySelector(`[accessible-name="${name}"]`)
  if (!el) throw new Error(`No button named ${name}`)
  return el
}

const finished = (code: string, name: string, feet: { opening: number | null; exported: number }, over: Partial<TraderFinishedStock> = {}): TraderFinishedStock => ({
  productId: code,
  code,
  name,
  active: true,
  opening: feet.opening === null ? null : { id: `o-${code}`, asOf: '2026-12-01', ton: null, feet: feet.opening, remarks: null },
  ton: { opening: null, legacyImported: 0, produced: null, exported: 0, current: 0 },
  feet: { opening: feet.opening, legacyImported: 0, produced: null, exported: feet.exported, current: (feet.opening ?? 0) - feet.exported },
  legacyImports: 0,
  exportLines: 1,
  beforeOpening: { legacyImports: 0, exportLines: 0 },
  incomplete: { ton: 1, feet: 0 },
  ...over,
})

/** The client's demo, as the backend reports it (see TradersStockTest). */
const demo: TraderStock = {
  rawMaterials: [
    {
      rawMaterialId: '1',
      code: 'RAW-LS',
      name: 'Raw Limestone',
      active: true,
      opening: { id: 'o1', asOf: '2026-12-01', ton: 398.84, feet: 9971, remarks: 'Yard count' },
      ton: { opening: 398.84, imported: 449, productionConsumption: null, rawSales: null, wastage: null, current: 847.84 },
      feet: { opening: 9971, imported: 11225, productionConsumption: null, rawSales: null, wastage: null, current: 21196 },
      imports: 1,
      beforeOpening: 0,
      incomplete: { ton: 0, feet: 0 },
    },
  ],
  finished: [
    finished('TR-34', '3/4 Size Limestone', { opening: 1000, exported: 734 }),
    finished('TR-12', '1/2 Size Limestone', { opening: 500, exported: 300 }),
    finished('TR-14', '1/4 Size Limestone', { opening: 400, exported: 150 }, {
      legacyImports: 1,
      ton: { opening: null, legacyImported: 8, produced: null, exported: 0, current: 8 },
    }),
    finished('TR-DUST', 'Dust', { opening: null, exported: 70 }),
  ],
  unassigned: { ton: 8, feet: 0, count: 3, references: ['IMP-2026-001', 'IMP-2026-002', 'IMP-2026-003'] },
  notRecorded: { raw: ['production_consumption', 'raw_sales', 'wastage'], finished: ['production'] },
}

describe('Traders stock on the Dashboard', () => {
  it('shows raw material and finished goods as two separate sections', () => {
    render(<StockOverview stock={demo} />)
    expect(screen.getByText('Raw Material Stock')).toBeTruthy()
    expect(screen.getByText('Finished Goods Stock')).toBeTruthy()
  })

  it("shows the client's raw figures: 9,971 + 11,225 = 21,196 Feet and 398.84 + 449 = 847.84 TON", () => {
    render(<StockOverview stock={demo} />)
    const raw = screen.getByRole('article', { name: 'Raw Limestone stock' })
    expect(within(raw).getByTestId('raw-current-feet').textContent).toBe('21,196')
    expect(within(raw).getByTestId('raw-current-ton').textContent).toBe('847.84')
    expect(raw.textContent).toContain('9,971')
    expect(raw.textContent).toContain('11,225')
    // Consumption, raw sales and wastage have no workflow yet — not invented, not deducted.
    expect(within(raw).getAllByText('Not yet recorded')).toHaveLength(6)
  })

  it('shows finished goods per product: opening − exported, production not yet recorded', () => {
    render(<StockOverview stock={demo} />)
    const p34 = screen.getByRole('article', { name: '3/4 Size Limestone stock' })
    expect(p34.textContent).toContain('266 Feet')
    expect(p34.textContent).toContain('Exported: 734')
    expect(within(p34).getAllByText('Not yet recorded').length).toBeGreaterThan(0)
    // Its TON total leaves out a line with no actual TON — and says so.
    expect(p34.textContent).toContain('TON total is incomplete: 1 record has no actual TON measurement')

    // Dust had no opening counted: 70 Feet out, shown below zero, as an alert.
    const dust = screen.getByRole('article', { name: 'Dust stock' })
    expect(dust.textContent).toContain('-70 Feet')
    expect(screen.getByRole('tab', { name: 'Stock Alerts (1)' })).toBeTruthy()
  })

  it('marks legacy imports and lists unassigned ones apart', () => {
    render(<StockOverview stock={demo} />)
    const p14 = screen.getByRole('article', { name: '1/4 Size Limestone stock' })
    expect(p14.textContent).toContain('Legacy — Pending Classification')
    expect(p14.textContent).toContain('Legacy imports: 8')
    expect(document.body.textContent).toContain('3 older imports have no product (8 TON)')
    expect(document.body.textContent).toContain('IMP-2026-001, IMP-2026-002, IMP-2026-003')
  })
})

describe('export stock shortage', () => {
  const shortages = [{ productId: '4', product: '3/4 Size Limestone', unit: 'feet' as const, available: 1000, requested: 1200, deficit: 200 }]

  it('reads the shortage out of the server refusal, and nothing else', () => {
    const body = { message: 'Not enough stock for this export.', code: 'stock_shortage', can_override: true, shortages: [{ product_id: 4, product: '3/4 Size Limestone', unit: 'feet', available: 1000, requested: 1200, deficit: 200 }] }
    expect(stockShortageOf(new ApiError(body.message, 422, undefined, body))).toEqual({ message: body.message, canOverride: true, shortages })
    expect(stockShortageOf(new ApiError('The date is required.', 422, { date: ['required'] }, { message: 'x', errors: {} }))).toBeNull()
    expect(stockShortageOf(new Error('offline'))).toBeNull()
  })

  it('lets an authorized user override only with a reason', async () => {
    const onOverride = vi.fn().mockResolvedValue(undefined)
    render(<StockShortageDialog open shortages={shortages} canOverride onOverride={onOverride} onClose={() => {}} />)

    const table = screen.getByRole('table', { name: 'Stock shortages' })
    expect(table.textContent).toContain('1,000 Feet')
    expect(table.textContent).toContain('1,200 Feet')
    expect(table.textContent).toContain('200 Feet')

    const overrideButton = screen.getByText('Override and save').closest('ui5-button') ?? screen.getByText('Override and save')
    expect(overrideButton.hasAttribute('disabled')).toBe(true)
    fireEvent.change(document.getElementById('stock-override-reason') as HTMLTextAreaElement, { target: { value: '  Boat arriving tomorrow ' } })
    expect(overrideButton.hasAttribute('disabled')).toBe(false)
    await act(async () => { fireEvent.click(screen.getByText('Override and save')) })
    expect(onOverride).toHaveBeenCalledWith('Boat arriving tomorrow')
  })

  it('offers no override to a user without the permission', () => {
    render(<StockShortageDialog open shortages={shortages} canOverride={false} onOverride={vi.fn()} onClose={() => {}} />)
    expect(screen.queryByText('Override and save')).toBeNull()
    expect(document.body.textContent).toContain('ask a user with the stock override permission')
  })
})

/** UI5's date picker reports its value in a `change` event's detail. */
const pickCountDate = (value: string) =>
  act(() => { document.getElementById('os-date')!.dispatchEvent(new CustomEvent('change', { detail: { value } })) })

describe('opening stock', () => {
  it('saves TON and Feet independently — a blank unit is sent as not counted', async () => {
    const onSave = vi.fn().mockResolvedValue(true)
    render(<OpeningStockPanel stock={demo} canEdit onSave={onSave} onRemove={vi.fn()} loadRemovalPreview={vi.fn()} />)

    fireEvent.click(button('Enter opening stock of Dust'))
    pickCountDate('2026-12-01')
    fireEvent.change(document.getElementById('os-feet') as HTMLInputElement, { target: { value: '100' } })
    await act(async () => { fireEvent.click(screen.getByText('Save opening stock')) })

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ product_id: 'TR-DUST', as_of: '2026-12-01', ton: null, feet: 100, remarks: null }))
    expect(onSave.mock.calls[0]![0]).not.toHaveProperty('raw_material_id')
  })

  it('never pre-fills the count date: it must be the real physical count date', async () => {
    const onSave = vi.fn()
    render(<OpeningStockPanel stock={demo} canEdit onSave={onSave} onRemove={vi.fn()} loadRemovalPreview={vi.fn()} />)
    fireEvent.click(button('Enter opening stock of Dust'))
    expect(document.body.textContent).toContain('actual date of the physical stock count')
    fireEvent.change(document.getElementById('os-feet') as HTMLInputElement, { target: { value: '100' } })
    await act(async () => { fireEvent.click(screen.getByText('Save opening stock')) })
    expect(onSave).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Choose the date the physical stock count was taken')
  })

  it('needs at least one unit', async () => {
    const onSave = vi.fn()
    render(<OpeningStockPanel stock={demo} canEdit onSave={onSave} onRemove={vi.fn()} loadRemovalPreview={vi.fn()} />)
    fireEvent.click(button('Enter opening stock of Dust'))
    pickCountDate('2026-12-01')
    await act(async () => { fireEvent.click(screen.getByText('Save opening stock')) })
    expect(onSave).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Enter the opening quantity in TON, Feet or both')
  })

  it('edits the raw material opening with its stored figures', () => {
    render(<OpeningStockPanel stock={demo} canEdit onSave={vi.fn()} onRemove={vi.fn()} loadRemovalPreview={vi.fn()} />)
    fireEvent.click(button('Edit opening stock of Raw Limestone'))
    expect((document.getElementById('os-ton') as HTMLInputElement).value).toBe('398.84')
    expect((document.getElementById('os-feet') as HTMLInputElement).value).toBe('9971')
  })

  it('warns when the count date is today, as that is often the data-entry date', () => {
    render(<OpeningStockPanel stock={demo} canEdit onSave={vi.fn()} onRemove={vi.fn()} loadRemovalPreview={vi.fn()} />)
    fireEvent.click(button('Enter opening stock of Dust'))
    expect(document.body.textContent).not.toContain("Today's date")
    pickCountDate(new Date().toLocaleDateString('en-CA'))
    expect(document.body.textContent).toContain("Today's date — only if the stock was physically counted today")
  })

  it('confirms removal with what is removed, the stock change and a required reason', async () => {
    const onRemove = vi.fn().mockResolvedValue(true)
    const loadRemovalPreview = vi.fn().mockResolvedValue({
      item: '3/4 Size Limestone', type: 'finished_product', opening: demo.finished[0]!.opening,
      current: { ton: 0, feet: 266 }, afterRemoval: { ton: 0, feet: -734 }, reactivatedRecords: 2,
    })
    render(<OpeningStockPanel stock={demo} canEdit onSave={vi.fn()} onRemove={onRemove} loadRemovalPreview={loadRemovalPreview} />)

    await act(async () => { fireEvent.click(button('Remove opening stock of 3/4 Size Limestone')) })
    expect(loadRemovalPreview).toHaveBeenCalledWith('o-TR-34')
    const summary = screen.getByLabelText('Removal preview')
    expect(summary.textContent).toContain('1 Dec 2026')
    expect(summary.textContent).toContain('1,000')
    const change = screen.getByRole('table', { name: 'Stock before and after removal' })
    expect(change.textContent).toContain('266')
    expect(change.textContent).toContain('-734')
    expect(summary.textContent).toContain('2 earlier records will count again')

    // No reason, no removal.
    await act(async () => { fireEvent.click(screen.getByText('Remove opening stock')) })
    expect(onRemove).not.toHaveBeenCalled()

    fireEvent.change(document.getElementById('reason-dialog-reason') as HTMLTextAreaElement, { target: { value: 'Count date was wrong' } })
    await act(async () => { fireEvent.click(screen.getByText('Remove opening stock')) })
    expect(onRemove).toHaveBeenCalledWith('o-TR-34', 'Count date was wrong')
  })

  it('maps the server stock shape', () => {
    const mapped = mapEntity<TraderStock>({
      raw_materials: [{ raw_material_id: 1, ton: { production_consumption: null, current: 1 } }],
      finished: [{ product_id: 4, before_opening: { export_lines: 2 } }],
    })
    expect(mapped.rawMaterials[0]!.rawMaterialId).toBe('1')
    expect(mapped.rawMaterials[0]!.ton.productionConsumption).toBeNull()
    expect(mapped.finished[0]!.beforeOpening.exportLines).toBe(2)
  })
})

describe('import form', () => {
  const rawMaterials: TraderRawMaterial[] = [{ id: '1', code: 'RAW-LS', name: 'Raw Limestone', active: true }]
  const products = [{ id: '7', name: '1/4 Size Limestone', code: 'TR-14', active: true } as Product]
  const form = (editing: TraderImport | null, onSubmit = vi.fn().mockResolvedValue(true)) => {
    render(<ImportForm open editing={editing} accounts={[]} products={products} rawMaterials={rawMaterials} feetPerTon={25} defaultUnit="feet" onSubmit={onSubmit} onCancelEdit={() => {}} />)
    return onSubmit
  }

  it('records a new import as raw material, never a finished product', async () => {
    const onSubmit = form(null)
    expect(document.getElementById('imp-product')).toBeNull()
    fireEvent.change(document.getElementById('imp-boat') as HTMLInputElement, { target: { value: 'MV Sonar Tori' } })
    fireEvent.change(document.getElementById('imp-qty') as HTMLInputElement, { target: { value: '11225' } })
    fireEvent.change(document.getElementById('imp-price-feet') as HTMLInputElement, { target: { value: '90' } })
    await act(async () => { fireEvent.click(screen.getByText(/Record import/)) })

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ raw_material_id: '1', unit: 'feet', feet: 11225 }))
    expect(onSubmit.mock.calls[0]![0]).not.toHaveProperty('product_id')
  })

  it('shows a legacy import as Pending Classification and keeps its product', async () => {
    const legacy = {
      id: '9', referenceNo: 'IMP-2026-004', date: '2026-12-02', boatName: 'Old', productId: '7', rawMaterialId: null,
      unit: 'ton', ton: 8, feet: 200, tonEstimated: false, feetEstimated: true, feetPerTon: 25,
      pricePerTon: 100, pricePerFeet: null, total: 800, paidAmount: 0, paidAccountId: null, createdAt: '',
    } as TraderImport
    const onSubmit = form(legacy)
    expect((document.getElementById('imp-legacy') as HTMLInputElement).value).toBe('Legacy — Pending Classification: 1/4 Size Limestone')
    expect(document.getElementById('imp-raw')).toBeNull()

    await act(async () => { fireEvent.click(screen.getByText('Save correction')) })
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]![0]).not.toHaveProperty('raw_material_id')
    expect(onSubmit.mock.calls[0]![0]).not.toHaveProperty('product_id')
  })
})
