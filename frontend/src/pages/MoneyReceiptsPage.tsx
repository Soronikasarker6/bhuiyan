import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { MoneyReceiptsView } from '@/features/receipts/MoneyReceiptsView'
import { useAppData } from '@/hooks/useAppData'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import { moneyReceiptService } from '@/services/api/moneyReceiptService'
import type { TraderMoneyReceipt } from '@/types'

/**
 * /receipts — Money Receipts on Bhuiyan Industry's books. Same screen and
 * rules as Traders: the customer is credited now, Cash & Bank only when posted.
 */
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : undefined)

export default function MoneyReceiptsPage() {
  const { data, loading, refresh } = useAppData()
  const [receipts, setReceipts] = useState<TraderMoneyReceipt[]>([])
  const [receiptsLoading, setReceiptsLoading] = useState(true)
  const perms = {
    create: usePermission(PERMISSIONS.RECEIPTS_CREATE),
    edit: usePermission(PERMISSIONS.RECEIPTS_EDIT),
    reverse: usePermission(PERMISSIONS.RECEIPTS_DELETE),
  }

  const loadReceipts = useCallback(async () => {
    try {
      setReceipts(await moneyReceiptService.list())
    } catch (e) {
      toast.error('Could not load money receipts', { description: errorMessage(e) })
    } finally {
      setReceiptsLoading(false)
    }
  }, [])
  useEffect(() => { loadReceipts() }, [loadReceipts])

  // Every receipt write moves a customer balance (and, when posted, Cash & Bank), so reload both.
  const save = useCallback(async (write: () => Promise<unknown>, success?: string) => {
    try {
      await write()
      await Promise.all([loadReceipts(), refresh?.()])
      if (success) toast.success(success)
      return true
    } catch (e) {
      toast.error('Could not save', { description: errorMessage(e) })
      await loadReceipts()
      return false
    }
  }, [loadReceipts, refresh])

  const source = useMemo(() => ({
    loading: loading || receiptsLoading,
    data: { customers: data.customers, accounts: data.accounts, moneyReceipts: receipts, settings: {} },
    save,
    api: moneyReceiptService,
    perms,
    filePrefix: 'bhuiyan-industry',
    // No transport cost on Money Receipts (same as Bhuiyan Traders). Receipts
    // saved earlier with one keep it: an edit here never sends transport_cost.
    transportCost: false,
    // The blank, hand-filled receipt pad — under Industry's own letterhead.
    blankTemplate: true,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [loading, receiptsLoading, data.customers, data.accounts, receipts, save, perms.create, perms.edit, perms.reverse])

  return <MoneyReceiptsView source={source} />
}
