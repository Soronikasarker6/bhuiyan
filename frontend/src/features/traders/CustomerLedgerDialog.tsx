import { useMemo } from 'react'
import { Dialog } from '@ui5/webcomponents-react/Dialog'
import { Bar } from '@ui5/webcomponents-react/Bar'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useTradersData } from '@/features/traders/TradersData'
import type { Customer } from '@/types'
import { formatCurrency, formatDate, formatTransportCost } from '@/utils/format'

const TYPE_LABEL: Record<string, string> = {
  opening_balance: 'Opening balance',
  sale: 'Invoice',
  sale_reversal: 'Invoice cancelled',
  payment: 'Payment',
  // A Money Receipt's transport cost, charged to the customer.
  other: 'Charge',
}

/**
 * One Bhuiyan Traders customer's ledger: every entry oldest-first with the
 * running balance (debit − credit) — the same calculation as the backend's
 * CustomerLedgerService. Positive = due, negative = advance.
 *
 * Transport shows in two ways:
 *  - a Money Receipt's transport is its own "Charge" row and counts in the balance;
 *  - an export invoice's transport cost appears on the invoice row as a note
 *    only. It is recorded beside the sale and is not in the invoice total, the
 *    due or Cash & Bank, so it is not added to the balance here either.
 */
export function CustomerLedgerDialog({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const { data } = useTradersData()

  /** Export id → its transport cost (only exports that have one). */
  const exportTransport = useMemo(() => {
    const map = new Map<string, number>()
    for (const e of data.exports) if (e.transportCost && e.transportCost > 0) map.set(String(e.id), e.transportCost)
    return map
  }, [data.exports])

  const rows = useMemo(() => {
    if (!customer) return []
    let running = 0
    return data.customerTransactions
      .filter((t) => t.customerId === customer.id)
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) || Number(a.id) - Number(b.id))
      .map((t) => {
        running += (t.debit ?? 0) - (t.credit ?? 0)
        const transport = t.type === 'sale' && t.traderExportId ? exportTransport.get(String(t.traderExportId)) ?? null : null
        return { ...t, balance: running, transport }
      })
  }, [customer, data.customerTransactions, exportTransport])

  const invoiceTransport = rows.reduce((sum, r) => sum + (r.transport ?? 0), 0)

  const balance = rows.length ? rows[rows.length - 1].balance : 0
  const balanceText = (b: number) => (b > 0.004 ? `${formatCurrency(b)} due` : b < -0.004 ? `${formatCurrency(-b)} advance` : formatCurrency(0))

  return (
    <Dialog open={customer !== null} headerText={customer ? `${customer.name} — ledger` : ''} onClose={onClose} className="w-[calc(100vw-2rem)] max-w-3xl">
      {rows.length === 0 ? (
        <p className="py-4 text-[0.8125rem] text-muted-foreground">No entries yet.</p>
      ) : (
        <div className="max-h-[60vh] overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead>Details</TableHead>
                <TableHead numeric>Debit</TableHead>
                <TableHead numeric>Credit</TableHead>
                <TableHead numeric>Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(t.date)}</TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{t.reference}</TableCell>
                  <TableCell>
                    <span className="block text-2xs text-muted-foreground">{TYPE_LABEL[t.type] ?? t.type}</span>
                    {t.description}
                    {t.transport ? (
                      <span className="block text-2xs text-muted-foreground" title="Recorded with the invoice; not added to the balance">
                        Transport {formatTransportCost(t.transport)} (not in balance)
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell numeric>{t.debit ? formatCurrency(t.debit) : ''}</TableCell>
                  <TableCell numeric className="text-success-700">{t.credit ? formatCurrency(t.credit) : ''}</TableCell>
                  <TableCell numeric className="whitespace-nowrap font-semibold">{balanceText(t.balance)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Bar
        slot="footer"
        design="Footer"
        startContent={
          <span className="text-[0.8125rem]">
            Balance: <strong>{balanceText(balance)}</strong>
            {invoiceTransport > 0 ? (
              <span className="ml-3 text-muted-foreground">Invoice transport: {formatTransportCost(invoiceTransport)} (not in balance)</span>
            ) : null}
          </span>
        }
        endContent={<Button variant="ghost" onClick={onClose}>Close</Button>}
      />
    </Dialog>
  )
}
