import type {
  MoneyReceiptMethod,
  TraderMoneyReceipt,
  TraderStock,
  Account,
  Category,
  CompanyProfile,
  Customer,
  CustomerTransaction,
  Direction,
  ID,
  Product,
  TraderExport,
  TraderImport,
  TradersSettings,
  TraderUnit,
  Transaction,
} from '@/types'
import { http } from './httpClient'
import { mapEntities, mapEntity, mapTransactions } from './mappers'
import type { CompanyProfileInput } from './companyProfileService'

/**
 * Bhuiyan Traders API — every call under /traders, where the backend scopes
 * all data to Traders' books and checks TRADERS_* permissions. Nothing here
 * ever touches Bhuiyan Industry's endpoints.
 */

export interface TradersData {
  profile: CompanyProfile
  settings: TradersSettings
  accounts: Account[]
  categories: Category[]
  transactions: Transaction[]
  products: Product[]
  customers: Customer[]
  customerTransactions: CustomerTransaction[]
  imports: TraderImport[]
  exports: TraderExport[]
  moneyReceipts: TraderMoneyReceipt[]
  stock: TraderStock
}

export interface ImportInput {
  date: string
  boat_name: string
  product_id: ID
  nv_no?: string | null
  truck_no?: string | null
  unit: TraderUnit
  ton: number | null
  feet: number | null
  other_is_estimate: boolean
  price_per_ton: number | null
  price_per_feet: number | null
  paid_amount: number
  paid_account_id: ID | null
  notes?: string
  reason?: string
}

export interface ExportLineInput {
  product_id: ID
  unit: TraderUnit
  ton: number | null
  feet: number | null
  other_is_estimate: boolean
  rate: number
}

export interface ExportInput {
  date: string
  customer_id: ID
  nv_no?: string | null
  truck_no?: string | null
  /** Optional; null clears it. Never added to the invoice total. */
  transport_cost?: number | null
  items: ExportLineInput[]
  paid_amount: number
  paid_account_id: ID | null
  notes?: string
  reason?: string
}

export interface ProductInput {
  name: string
  code: string
  unit: string
  description?: string
  active: boolean
  defaultPricePerTon?: number | null
  defaultPricePerFeet?: number | null
}

export interface CustomerInput {
  name: string
  phone?: string
  address?: string
  company?: string
  notes?: string
  /** Owed before using this system (create only — posted as an opening entry on the customer's ledger). */
  opening_balance?: number
  /** With a type, opening_balance is a positive amount: a Due (they owe) or an Advance (paid ahead). */
  opening_balance_type?: 'due' | 'advance'
  opening_balance_date?: string
  opening_balance_note?: string
}

export interface MoneyReceiptInput {
  customer_id?: ID
  date: string
  description?: string
  amount: number
  /** Optional transport cost the customer pays on top; null clears it, left out keeps it. */
  transport_cost?: number | null
  method: MoneyReceiptMethod
  /** Cheque details are optional; null = not given. */
  bank_name?: string | null
  cheque_no?: string | null
  cheque_date?: string | null
}

const normalizeProfile = (p: CompanyProfile): CompanyProfile => ({
  ...p,
  tagline: p.tagline ?? '',
  ownerName: p.ownerName ?? '',
  designation: p.designation ?? '',
  phone: p.phone ?? '',
  email: p.email ?? '',
  address: p.address ?? '',
  website: p.website ?? '',
})

const productBody = (p: ProductInput) => ({
  name: p.name,
  code: p.code,
  unit: p.unit,
  description: p.description ?? null,
  active: p.active,
  default_price_per_ton: p.defaultPricePerTon ?? null,
  default_price_per_feet: p.defaultPricePerFeet ?? null,
})

export const EMPTY_STOCK: TraderStock = { products: [], unassigned: { ton: 0, feet: 0, count: 0 } }

export const tradersService = {
  async bootstrap(): Promise<TradersData> {
    const raw = await http.get<Record<string, unknown>>('/traders/bootstrap')
    return {
      profile: normalizeProfile(mapEntity<CompanyProfile>(raw.profile)),
      settings: mapEntity<TradersSettings>(raw.settings),
      accounts: mapEntities(raw.accounts),
      categories: mapEntities(raw.categories),
      transactions: mapTransactions(raw.transactions),
      products: mapEntities(raw.products),
      customers: mapEntities(raw.customers),
      customerTransactions: mapEntities(raw.customerTransactions),
      imports: mapEntities(raw.imports),
      exports: mapEntities(raw.exports),
      moneyReceipts: mapEntities(raw.moneyReceipts ?? []),
      stock: raw.stock ? mapEntity<TraderStock>(raw.stock) : EMPTY_STOCK,
    }
  },

  updateSettings(s: TradersSettings): Promise<unknown> {
    return http.put('/traders/settings', {
      feet_per_ton: s.feetPerTon,
      invoice_prefix: s.invoicePrefix,
      default_unit: s.defaultUnit,
      pdf_footer_note: s.pdfFooterNote,
    })
  },

  updateProfile(input: CompanyProfileInput): Promise<unknown> {
    const form = new FormData()
    form.set('name', input.name)
    form.set('tagline', input.tagline)
    form.set('owner_name', input.ownerName)
    form.set('designation', input.designation)
    form.set('phone', input.phone)
    form.set('email', input.email)
    form.set('address', input.address)
    form.set('website', input.website)
    if (input.logo) form.set('logo', input.logo)
    if (input.removeLogo) form.set('remove_logo', '1')
    return http.post('/traders/company-profile', form)
  },

  createProduct: (p: ProductInput) => http.post('/traders/products', productBody(p)),
  updateProduct: (id: ID, p: ProductInput) => http.put(`/traders/products/${id}`, productBody(p)),
  removeProduct: (id: ID) => http.delete(`/traders/products/${id}`),

  async createCustomer(c: CustomerInput): Promise<Customer> {
    return mapEntity<Customer>(await http.post('/traders/customers', c))
  },
  updateCustomer: (id: ID, c: CustomerInput) => http.put(`/traders/customers/${id}`, c),
  removeCustomer: (id: ID) => http.delete(`/traders/customers/${id}`),

  // Money Receipts — credit the customer now; Cash & Bank only when posted.
  createReceipt: (r: MoneyReceiptInput) => http.post('/traders/money-receipts', r),
  updateReceipt: (id: ID, r: MoneyReceiptInput) => http.put(`/traders/money-receipts/${id}`, r),
  postReceipt: (id: ID, accountId: ID, date: string) => http.post(`/traders/money-receipts/${id}/post`, { account_id: accountId, date }),
  cancelReceipt: (id: ID, reason?: string) => http.post(`/traders/money-receipts/${id}/cancel`, { reason }),
  bounceReceipt: (id: ID, reason?: string) => http.post(`/traders/money-receipts/${id}/bounce`, { reason }),
  async nextReceiptNo(date: string): Promise<string> {
    return (await http.get<{ receipt_no: string }>(`/traders/money-receipts/next-no?date=${encodeURIComponent(date)}`)).receipt_no
  },

  createCategory: (name: string, direction: Direction) => http.post('/traders/categories', { name, direction }),
  updateCategory: (id: ID, name: string, direction: Direction) => http.put(`/traders/categories/${id}`, { name, direction }),
  removeCategory: (id: ID) => http.delete(`/traders/categories/${id}`),

  createImport: (i: ImportInput) => http.post('/traders/imports', i),
  updateImport: (id: ID, i: ImportInput) => http.put(`/traders/imports/${id}`, i),
  removeImport: (id: ID, reason?: string) => http.delete(`/traders/imports/${id}`, reason ? { reason } : undefined),

  async createExport(e: ExportInput): Promise<TraderExport> {
    return mapEntity<TraderExport>(await http.post('/traders/exports', e))
  },
  updateExport: (id: ID, e: ExportInput) => http.put(`/traders/exports/${id}`, e),
  removeExport: (id: ID, reason?: string) => http.delete(`/traders/exports/${id}`, reason ? { reason } : undefined),
  async nextInvoiceNo(date: string): Promise<string> {
    return (await http.get<{ invoice_no: string }>(`/traders/exports/next-invoice-no?date=${date}`)).invoice_no
  },

  /** A customer's later payment against their due — a Traders Cash In when an account is chosen. */
  recordPayment: (customerId: ID, input: { date: string; amount: number; accountId?: ID; method?: string }) =>
    http.post(`/traders/customers/${customerId}/payments`, {
      date: input.date,
      amount: input.amount,
      account_id: input.accountId,
      method: input.method,
    }),
  updatePayment: (
    customerId: ID,
    transactionId: ID,
    input: { date: string; amount: number; accountId?: ID; customerId?: ID; method?: string; reason?: string; expectedUpdatedAt?: string },
  ) =>
    http.put(`/traders/customers/${customerId}/payments/${transactionId}`, {
      date: input.date,
      amount: input.amount,
      account_id: input.accountId,
      customer_id: input.customerId,
      method: input.method,
      reason: input.reason,
      expected_updated_at: input.expectedUpdatedAt,
    }),
}
