import { MoneyReceiptsView } from '@/features/receipts/MoneyReceiptsView'
import { useTradersData } from '@/features/traders/TradersData'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { tradersService } from '@/services/api/tradersService'

/** /bhuiyantraders/receipts — Money Receipts on Bhuiyan Traders' books. */
export default function TradersMoneyReceiptsPage() {
  const { data, loading, save } = useTradersData()
  const perms = {
    create: usePermission(PERMISSIONS.TRADERS_RECEIPTS_CREATE),
    edit: usePermission(PERMISSIONS.TRADERS_RECEIPTS_EDIT),
    reverse: usePermission(PERMISSIONS.TRADERS_RECEIPTS_DELETE),
  }
  return <MoneyReceiptsView source={{ loading, data, save, api: tradersService, perms, filePrefix: 'bhuiyan-traders', blankTemplate: true, transportCost: false }} />
}
