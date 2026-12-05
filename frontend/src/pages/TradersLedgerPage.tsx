import { AlertTriangle } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { CashBankLedger, type LedgerBranding } from '@/features/ledger/CashBankLedger'
import { AccountsPanel } from '@/features/ledger/AccountsPanel'
import { useTradersData, useTradersLedgerSource } from '@/features/traders/TradersData'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'

/**
 * /bhuiyan_trader/ledger — Bhuiyan Traders' own Cash & Bank Ledger: the same
 * ledger component as Bhuiyan Industry's, fed from Traders' books only. Export
 * "paid now" amounts and customer payments land here as Cash In, import
 * payments as Cash Out.
 */
export default function TradersLedgerPage() {
  const { data, refresh } = useTradersData()
  const ledger = useTradersLedgerSource()
  const canManageAccounts = usePermission(PERMISSIONS.TRADERS_SETTINGS_EDIT)

  const branding: LedgerBranding = {
    company: data.profile.name.toUpperCase(),
    csvPrefix: 'bhuiyan-traders-cash-bank-ledger',
    printBrand: { name: data.profile.name, tagline: data.profile.tagline || 'Cash & Bank Ledger' },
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
    <CashBankLedger source={ledger} branding={branding}>
      {canManageAccounts && !ledger.loading && (
        <div className="mt-4">
          <AccountsPanel
            title="Bhuiyan Traders accounts"
            description="Bhuiyan Traders' cash box and bank accounts. Every entry above is recorded against one of these."
            accounts={ledger.accounts}
            transactions={ledger.transactions}
            onChange={ledger.updateAccounts}
          />
        </div>
      )}
    </CashBankLedger>
  )
}
