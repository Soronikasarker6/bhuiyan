import { useMemo } from 'react'
import { Dialog } from '@ui5/webcomponents-react/Dialog'
import { Bar } from '@ui5/webcomponents-react/Bar'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useTradersData } from '@/features/traders/TradersData'
import type { Customer, CustomerTransaction } from '@/types'
import { formatCurrency, formatDate } from '@/utils/format'

const TYPE_LABEL: Record<string, string> = {
  opening_balance: 'Opening balance',
  sale: 'Invoice',
  sale_reversal: 'Invoice cancelled',
  payment: 'Payment',
  // A Money Receipt's transport cost, charged to the customer.
  other: 'Charge',
}

/** An export's transportation debit is an `other` row linked to the export. */
const typeLabel = (t: CustomerTransaction) => (t.type === 'other' && t.traderExportId ? 'Transportation cost' : TYPE_LABEL[t.type] ?? t.type)

/**
 * One Bhuiyan Traders customer's ledger: every entry oldest-first with the
 * running balance (debit − credit) — the same calculation as the backend's
 * CustomerLedgerService. Positive = due, negative = advance.
 *
 * An export's transportation cost is its own debit row ("Transportation Cost
 * — <invoice>") beside the invoice's product debit, so both move the running
 * balance. A Money Receipt's transport is its own "Charge" row.
 */
export function CustomerLedgerDialog({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const { data } = useTradersData()

  const rows = useMemo(() => {
    if (!customer) return []
    let running = 0
    return data.customerTransactions
      .filter((t) => t.customerId === customer.id)
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) || Number(a.id) - Number(b.id))
      .map((t) => {
        running += (t.debit ?? 0) - (t.credit ?? 0)
        return { ...t, balance: running }
      })
  }, [customer, data.customerTransactions])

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
                    <span className="block text-2xs text-muted-foreground">{typeLabel(t)}</span>
                    {t.description}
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
        startContent={<span className="text-[0.8125rem]">Balance: <strong>{balanceText(balance)}</strong></span>}
        endContent={<Button variant="ghost" onClick={onClose}>Close</Button>}
      />
    </Dialog>
  )
}
