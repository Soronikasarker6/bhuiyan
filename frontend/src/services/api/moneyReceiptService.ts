import type { ID, TraderMoneyReceipt } from '@/types'
import { http } from './httpClient'
import { mapEntities } from './mappers'
import type { MoneyReceiptInput } from './tradersService'

/** Bhuiyan Industry's Money Receipts — same API shape as the Traders one, on Industry's books. */
export const moneyReceiptService = {
  async list(): Promise<TraderMoneyReceipt[]> {
    return mapEntities<TraderMoneyReceipt>(await http.get('/money-receipts'))
  },
  createReceipt: (r: MoneyReceiptInput) => http.post('/money-receipts', r),
  updateReceipt: (id: ID, r: MoneyReceiptInput) => http.put(`/money-receipts/${id}`, r),
  postReceipt: (id: ID, accountId: ID, date: string) => http.post(`/money-receipts/${id}/post`, { account_id: accountId, date }),
  cancelReceipt: (id: ID, reason?: string) => http.post(`/money-receipts/${id}/cancel`, { reason }),
  bounceReceipt: (id: ID, reason?: string) => http.post(`/money-receipts/${id}/bounce`, { reason }),
  async nextReceiptNo(date: string): Promise<string> {
    return (await http.get<{ receipt_no: string }>(`/money-receipts/next-no?date=${encodeURIComponent(date)}`)).receipt_no
  },
}
