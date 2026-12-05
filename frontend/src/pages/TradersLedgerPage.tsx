import { AlertTriangle } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { CashBankLedger, type LedgerBranding } from '@/features/ledger/CashBankLedger'
import { useTradersData, useTradersLedgerSource } from '@/features/traders/TradersData'
import { Link } from 'react-router-dom'

/**
 * /bhuiyantraders/ledger — Bhuiyan Traders' own Cash & Bank Ledger: the same
 * ledger component as Bhuiyan Industry's, fed from Traders' books only. Export
 * "paid now" amounts and customer payments land here as Cash In, import
 * payments as Cash Out.
 */
export default function TradersLedgerPage() {
  const { data, refresh } = useTradersData()
  const ledger = useTradersLedgerSource()

  const branding: LedgerBranding = {
    company: data.profile.name.toUpperCase(),
    csvPrefix: 'bhuiyan-traders-cash-bank-ledger',
    printBrand: { ...data.profile, tagline: data.profile.tagline || 'Cash & Bank Ledger' },
    exportInRegister: true,
    // Accounts are managed in Settings → Accounts (the only place, to avoid a duplicate panel here).
    accountsAction: <Button asChild><Link to="/bhuiyantraders/settings">Add accounts in Settings</Link></Button>,
  }

  if (ledger.error && !ledger.loading) {
    return (
      <Section>
        <EmptyState
          icon={AlertTriangle}
          size="lg"
          title="Could not load the Bhuiyan Traders ledger"
          description={ledger.error}
          action={<Button onClick={() => refresh()}>Try again</Button>}
        />
      </Section>
    )
  }

  return (
    <CashBankLedger source={ledger} branding={branding} />
  )
}
