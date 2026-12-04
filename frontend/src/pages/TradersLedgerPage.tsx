import { AlertTriangle } from 'lucide-react'
import { Section } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { CashBankLedger, type LedgerBranding } from '@/features/ledger/CashBankLedger'
import { AccountsPanel } from '@/features/ledger/AccountsPanel'
import { useTradersLedger } from '@/features/traders/useTradersLedger'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'

const TRADERS_BRANDING: LedgerBranding = {
  company: 'BHUIYAN TRADERS',
  csvPrefix: 'bhuiyan-traders-cash-bank-ledger',
  printBrand: { name: 'BHUIYAN TRADERS', tagline: 'Cash & Bank Ledger' },
}

/**
 * /bhuiyan_trader — Bhuiyan Traders' own Cash & Bank Ledger, in the app frame
 * with Traders' own sidebar (AppLayout shell="traders"). It is not listed
 * anywhere in Bhuiyan Industry's frame.
 *
 * The same ledger as Bhuiyan Industry's (CashBankLedger: Cash In/Out,
 * transfers, filters, running balances, edit/void, CSV/PDF), fed from
 * Traders' separate books via useTradersLedger. The backend scopes every
 * /traders request to Traders' accounts and transactions, so nothing of
 * Bhuiyan Industry's can appear here, and nothing recorded here reaches
 * Industry's ledger, dashboard, reports or P&L.
 */
export default function TradersLedgerPage() {
  const ledger = useTradersLedger()
  const canManageAccounts = usePermission(PERMISSIONS.SETTINGS_EDIT)

  return (
    <div>
      {ledger.error && !ledger.loading ? (
        <Section>
          <EmptyState
            icon={AlertTriangle}
            size="lg"
            title="Could not load the Bhuiyan Traders ledger"
            description={ledger.error}
            action={<Button onClick={() => ledger.refresh()}>Try again</Button>}
          />
        </Section>
      ) : (
        <CashBankLedger source={ledger} branding={TRADERS_BRANDING}>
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
      )}
    </div>
  )
}
