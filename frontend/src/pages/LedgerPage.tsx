import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { CashBankLedger, type LedgerBranding, type LedgerSource } from '@/features/ledger/CashBankLedger'
import { useAppData } from '@/hooks/useAppData'

const INDUSTRY_BRANDING: LedgerBranding = {
  csvPrefix: 'cash-bank-ledger',
  accountsAction: (
    <Button asChild>
      <Link to="/settings">Add accounts</Link>
    </Button>
  ),
}

/**
 * Bhuiyan Industry's Cash & Bank Ledger — the shared ledger (CashBankLedger)
 * fed from the app-wide data, exactly as this page always read and wrote it.
 * Bhuiyan Traders' separate ledger is TradersLedgerPage.
 */
export default function LedgerPage() {
  const { data, loading, update, recordPayment, updatePayment, updateTransaction, voidTransaction } = useAppData()

  const source = useMemo<LedgerSource>(
    () => ({
      loading,
      accounts: data.accounts,
      categories: data.categories,
      transactions: data.transactions,
      customers: data.customers,
      customerTransactions: data.customerTransactions,
      // New rows are prepended to the register and saved as one update —
      // the same call this page has always made.
      createEntries: (entries) => update('transactions', [...entries, ...data.transactions]),
      updateTransaction,
      voidTransaction,
      recordPayment,
      updatePayment,
    }),
    [loading, data, update, updateTransaction, voidTransaction, recordPayment, updatePayment],
  )

  return <CashBankLedger source={source} branding={INDUSTRY_BRANDING} />
}
