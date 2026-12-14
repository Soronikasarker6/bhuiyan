import './ui5/bootstrap'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { CompanyProfileProvider } from '@/hooks/useCompanyProfile'
import { PrintProvider, usePrint, type PrintPayload } from '@/features/reports/PrintSheet'
import { formatCurrency, formatTons } from '@/utils/format'
import './styles/index.css'

const w = window as unknown as { __ready?: boolean; print: () => void }
w.print = () => { w.__ready = true }
const params = new URLSearchParams(location.search)
const brand = params.get('brand') === '1' ? { brand: { name: 'BHUIYAN TRADERS', tagline: 'Limestone Import & Export' } } : {}
const n = Number(params.get('rows') ?? 93)
const kind = params.get('kind') ?? 'sales'

function sales(cols: number): PrintPayload {
  const rows = Array.from({ length: n }, (_, i) => {
    const ton = 37 + ((i * 37) % 500) / 100
    const total = Math.round(ton * 8500)
    const paid = i % 3 === 0 ? 0 : total
    return { invoice: `INV-2026-${String(160 - i).padStart(3, '0')}`, date: `${7 - (i % 3)} Nov 2026`, customer: i % 7 === 6 ? 'Bhuiyan Enterprise (Dust)' : 'SM Jakariya', type: 'Raw material', truck: `DMT 15-${3216 + i * 7}`, product: i % 5 === 4 ? 'Grey Limestone' : 'Vietnam White Limestones', mesh: 'Loose (raw)', ton: formatTons(ton), total: formatCurrency(total), paid: formatCurrency(paid), due: formatCurrency(total - paid), status: paid ? 'Paid' : 'Due' }
  })
  const all = [
    { key: 'invoice', label: 'Invoice' }, { key: 'date', label: 'Date' }, { key: 'customer', label: 'Customer' }, { key: 'type', label: 'Type' },
    { key: 'truck', label: 'Truck' }, { key: 'product', label: 'Product' }, { key: 'mesh', label: 'Mesh / Size' },
    { key: 'ton', label: 'Billable TON', align: 'right' as const }, { key: 'total', label: 'Total', align: 'right' as const },
    { key: 'paid', label: 'Paid', align: 'right' as const }, { key: 'due', label: 'Due', align: 'right' as const }, { key: 'status', label: 'Status' },
  ]
  return {
    title: 'Raw material Sales Report', subtitle: '1 November 2026 to 13 December 2026',
    meta: [{ label: 'Total TON sold', value: '3,224.33 Ton' }, { label: 'Total invoices', value: String(n) }],
    columns: cols < 12 ? [all[0], all[1], all[5], all[7], all[8]] : all,
    rows, totals: { invoice: `Total (${n})`, ton: '3,224.33 Ton', total: formatCurrency(26817561), paid: formatCurrency(9000000), due: formatCurrency(17817561) },
  }
}

function ledger(): PrintPayload {
  const rows = Array.from({ length: n }, (_, i) => i % 2 === 0
    ? { date: '15 Aug 2026', invoice: `INV-2026-${String(i + 1).padStart(3, '0')}`, customer: 'Meghna Glass Works', details: 'Vietnam White Limestone 250', bags: '100', perKg: '50', ton: '5.00', price: formatCurrency(5000), total: formatCurrency(25000), credit: '' }
    : { date: '15 Aug 2026', invoice: 'CASH/BANK', customer: 'Meghna Glass Works', details: 'PAYMENT', bags: '', perKg: '', ton: '', price: '', total: '', credit: formatCurrency(20000) })
  return {
    title: 'Customer Ledger', subtitle: `${n} entries · All customers`,
    columns: [
      { key: 'date', label: 'Date' }, { key: 'invoice', label: 'Invoice' }, { key: 'customer', label: 'Customer' }, { key: 'details', label: 'Details' },
      { key: 'bags', label: 'Bag count', align: 'right' }, { key: 'perKg', label: 'Per kg', align: 'right' }, { key: 'ton', label: 'TON', align: 'right' },
      { key: 'price', label: 'Price', align: 'right' }, { key: 'total', label: 'Total', align: 'right' }, { key: 'credit', label: 'Credit', align: 'right' },
    ],
    rows, totals: { date: '', details: 'Total', total: formatCurrency(109700), credit: formatCurrency(65000) },
    balance: { label: 'Due Amount', amount: formatCurrency(44700), words: 'Forty-Four Thousand Seven Hundred Taka Only' },
  }
}

const payload: PrintPayload = { ...(kind === 'ledger' ? ledger() : sales(Number(params.get('cols') ?? 12))), ...brand }

function Go() {
  const { print } = usePrint()
  useEffect(() => { Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 6000))]).then(() => setTimeout(() => print(payload), 300)) }, [print])
  return null
}
createRoot(document.getElementById('root')!).render(<CompanyProfileProvider><PrintProvider><Go /></PrintProvider></CompanyProfileProvider>)
