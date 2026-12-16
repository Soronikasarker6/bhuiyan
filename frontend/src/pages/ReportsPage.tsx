import { amountToWords } from '@/utils/amountInWords'
import { useMemo, useState } from 'react'
import {
  BarChart3,
  BookText,
  Boxes,
  ChevronDown,
  FileText,
  Landmark,
  PiggyBank,
  Receipt,
  Scale,
  Ship,
  Truck,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react'
import { toast } from 'sonner'
import { Section } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DateRangePicker } from '@/components/ui/date-range-picker'
import { Badge } from '@/components/ui/misc'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { PageSkeleton } from '@/components/PageSkeleton'
import { ExportMenu } from '@/components/ExportMenu'
import { cn } from '@/utils/cn'
import { usePrint, printPayloadToCsv, type PrintPayload } from '@/features/reports/PrintSheet'
import { truckWeightReportPayload } from '@/features/reports/truckWeightReport'
import { useAppData } from '@/hooks/useAppData'
import { usePageHeader } from '@/hooks/usePageHeader'
import type { PaymentStatus, SaleType } from '@/types'
import { usePermission } from '@/hooks/useAuth'
import { PERMISSIONS } from '@/constants/permissions'
import {
  accountBalances,
  buildLedgerRows,
  categoryBreakdown,
  companyCostCategoryTotals,
  monthMovement,
  totalBalances,
} from '@/utils/ledger'
import { buildImportRows, importsByProduct } from '@/utils/imports'
import { allMeshStock, totalStockBags, totalStockTon } from '@/utils/productionStock'
import { allRawMaterialStock, allShipmentCycles, buildWastageRows } from '@/utils/rawMaterial'
import {
  buildSaleSummaries,
  filterSaleSummaries,
  salesByCustomer,
  salesByMeshSize,
  salesByProduct,
  truckWeightRows,
  finishedSaleMovements,
  rawMaterialSaleMovements,
  isRawMaterialSale,
  standingSales,
  saleTypeOf,
  SALE_TYPE_LABEL,
} from '@/utils/sales'
import { bagKgOf, meshSizeNameOf, productNameOf } from '@/utils/products'
import { customerDisplayLabel } from '@/utils/customerLedger'
import { SALE_STATUS_LABEL } from '@/constants/saleStatus'
import {
  buildCustomerLedgerRows,
  customerNameOf,
  customerTotals,
  filterCustomerTransactions,
  formatCustomerBalance,
  openingBalanceTotal,
  transactionsForCustomer,
} from '@/utils/customerLedger'
import { yearlyProfit, yearlyProfitTotals } from '@/utils/profit'
import { downloadTextFile } from '@/utils/download'
import {
  MONTHS,
  firstDayOfMonth,
  firstDayOfWeek,
  formatCurrency,
  formatDate,
  formatDateLong,
  formatNumber,
  formatTons,
  formatTransportCost,
  isWithin,
  lastDayOfMonth,
  makeMonthKey,
  todayISO,
} from '@/utils/format'

/**
 * Reports.
 *
 * Every report builds the same plain payload — columns, rows, totals — which
 * is then either printed as a document or written out as CSV. Keeping every
 * report in that one shape is what stops "print" and "export" drifting into
 * producing different numbers for the same thing.
 */

interface ReportDefinition {
  id: string
  group: 'Production' | 'Sales' | 'Customer' | 'Company Finance'
  name: string
  description: string
  icon: typeof FileText
  build: () => PrintPayload
  /** Rows available, so an empty report can say so before it is opened. */
  count: number
}

const ALL = '__all__'

export default function ReportsPage() {
  const { data, loading } = useAppData()
  // Raw material sold straight from the yard — subtracted from raw stock beside production and wastage, never as either.
  const rawSales = useMemo(() => rawMaterialSaleMovements(data.sales, data.saleItems), [data.sales, data.saleItems])
  const finishedSales = useMemo(
    () => finishedSaleMovements(data.sales, data.saleItems, data.meshSizes),
    [data.sales, data.saleItems, data.meshSizes],
  )
  const { print } = usePrint()

  const thisYear = new Date().getFullYear()
  const thisMonth = new Date().getMonth()

  const [from, setFrom] = useState(firstDayOfMonth(thisYear, thisMonth))
  const [to, setTo] = useState(todayISO())
  const [year, setYear] = useState(thisYear)
  const [productFilter, setProductFilter] = useState(ALL)
  const [customerFilter, setCustomerFilter] = useState(ALL)
  const [statusFilter, setStatusFilter] = useState<PaymentStatus | typeof ALL>(ALL)
  const [accountFilter, setAccountFilter] = useState(ALL)
  const [saleTypeFilter, setSaleTypeFilter] = useState<SaleType | typeof ALL>(ALL)
  const [truckFilter, setTruckFilter] = useState('')
  const [showMoreFilters, setShowMoreFilters] = useState(false)
  // Rate/TON and amounts on the raw material report follow the same permission as everywhere else.
  const canViewRate = usePermission(PERMISSIONS.SALES_RATE_VIEW)

  const activeSecondaryFilters = [productFilter, customerFilter, statusFilter, accountFilter, saleTypeFilter, truckFilter || ALL].filter(
    (v) => v !== ALL,
  ).length

  const rangeLabel = `${formatDateLong(from)} to ${formatDateLong(to)}`

  // ---------------------------------------------------------------- sources

  const importsInRange = useMemo(
    () =>
      buildImportRows(data.rawMaterialImports, data.products)
        .filter((row) => isWithin(row.date, from, to))
        .filter((row) => productFilter === ALL || row.productId === productFilter),
    [data.rawMaterialImports, data.products, from, to, productFilter],
  )

  const productionInRange = useMemo(
    () =>
      data.productionEntries
        .filter((row) => isWithin(row.date, from, to))
        .filter((row) => productFilter === ALL || row.productId === productFilter),
    [data.productionEntries, from, to, productFilter],
  )

  const allSales = useMemo(
    () =>
      buildSaleSummaries(
        data.sales,
        data.saleItems,
        data.products,
        data.meshSizes,
        data.customers,
        data.customerTransactions,
      ),
    [data.sales, data.saleItems, data.products, data.meshSizes, data.customers, data.customerTransactions],
  )

  const salesInRange = useMemo(
    () =>
      filterSaleSummaries(allSales, {
        from,
        to,
        productId: productFilter === ALL ? undefined : productFilter,
        customerId: customerFilter === ALL ? undefined : customerFilter,
        status: statusFilter === ALL ? undefined : statusFilter,
        saleType: saleTypeFilter === ALL ? undefined : saleTypeFilter,
      }).filter((s) => !truckFilter.trim() || (s.truckNo ?? '').toLowerCase().includes(truckFilter.trim().toLowerCase())),
    [allSales, from, to, productFilter, customerFilter, statusFilter, saleTypeFilter, truckFilter],
  )


  /**
   * Reversed sales are listed (marked Reversed) so the history stays
   * traceable, but every total and aggregate counts only the ones that stand.
   */
  const countedSalesInRange = useMemo(() => standingSales(salesInRange), [salesInRange])

  const countedRawSalesInRange = useMemo(() => countedSalesInRange.filter(isRawMaterialSale), [countedSalesInRange])

  /**
   * The Truck-wise report's rows: every standing sale with a truck number,
   * under every sales filter (date, customer, product, sale type, truck),
   * grouped by truck and then by date.
   */
  const truckSalesInRange = useMemo(
    () =>
      countedSalesInRange
        .filter((s) => s.truckNo?.trim())
        .sort((a, b) => (a.truckNo ?? '').localeCompare(b.truckNo ?? '') || a.date.localeCompare(b.date) || a.invoiceNo.localeCompare(b.invoiceNo)),
    [countedSalesInRange],
  )

  const ledgerInRange = useMemo(
    () =>
      buildLedgerRows(data.transactions, data.accounts, {
        from,
        to,
        accountId: accountFilter === ALL ? undefined : accountFilter,
      }),
    [data.transactions, data.accounts, from, to, accountFilter],
  )

  const customerTxnsInRange = useMemo(
    () =>
      filterCustomerTransactions(data.customerTransactions, {
        from,
        to,
        customerId: customerFilter === ALL ? undefined : customerFilter,
      }),
    [data.customerTransactions, from, to, customerFilter],
  )

  // ---------------------------------------------------------------- reports

  const reports = useMemo<ReportDefinition[]>(() => {
    const stock = allMeshStock(data.products, data.meshSizes, data.productionEntries, data.saleItems, data.sales)
    const importProductTotals = importsByProduct(importsInRange, data.products)
    const rawStock = allRawMaterialStock(
      data.products,
      data.shipmentCycles,
      data.rawMaterialImports,
      data.wastageEntries,
      data.productionEntries,
      (meshId) => bagKgOf(data.meshSizes, meshId),
      rawSales,
      finishedSales,
    )
    const shipmentCycleRows = allShipmentCycles(
      data.products,
      data.shipmentCycles,
      data.rawMaterialImports,
      data.wastageEntries,
      data.productionEntries,
      (meshId) => bagKgOf(data.meshSizes, meshId),
      rawSales,
    )
    const wastageInRange = buildWastageRows(data.wastageEntries, data.products)
      .filter((row) => isWithin(row.date, from, to))
      .filter((row) => productFilter === ALL || row.productId === productFilter)
    const profitYear = yearlyProfit(year, {
      sales: data.sales,
      saleItems: data.saleItems,
      products: data.products,
      meshSizes: data.meshSizes,
      rawMaterialImports: data.rawMaterialImports,
      transactions: data.transactions,
      categories: data.categories,
      companyCostSelections: data.companyCostSelections,
    })
    const profitTotals = yearlyProfitTotals(profitYear)

    // Company Costs by category, summed across the whole year — each
    // month's selected+eligible categories (companyCostCategoryTotals),
    // aggregated by name, so the PDF/CSV shows "Salary ৳600,000" rather than
    // any individual Cash Out transaction or person's name (§11).
    const companyCostsByCategory = (() => {
      const totals = new Map<string, number>()
      for (let monthIndex = 0; monthIndex < 12; monthIndex++) {
        const monthKey = makeMonthKey(year, monthIndex)
        for (const row of companyCostCategoryTotals(data.transactions, data.categories, data.companyCostSelections, monthKey)) {
          if (!row.selected) continue
          totals.set(row.name, (totals.get(row.name) ?? 0) + row.amount)
        }
      }
      return [...totals.entries()]
        .map(([category, amount]) => ({ category, amount }))
        .sort((a, b) => b.amount - a.amount)
    })()
    const balances = accountBalances(data.accounts, data.transactions, to)
    const balanceTotals = totalBalances(balances)

    const customerSummaries = data.customers.map((customer) => {
      const txns = transactionsForCustomer(data.customerTransactions, customer.id)
      return { customer, totals: customerTotals(txns) }
    })

    const outstanding = customerSummaries.filter((c) => c.totals.totalDue > 0).sort((a, b) => b.totals.totalDue - a.totals.totalDue)
    const withAdvance = customerSummaries.filter((c) => c.totals.availableAdvance > 0).sort((a, b) => b.totals.availableAdvance - a.totals.availableAdvance)
    // Sales still owing something. `advance` is settled — covered by credit
    // the customer already held — so it belongs with `paid` here, not with
    // the unpaid ones.
    const creditSales = countedSalesInRange.filter((s) => s.status !== 'paid' && s.status !== 'advance')
    const paymentsInRange = customerTxnsInRange.filter((t) => t.type === 'payment')
    // Balances come from the full ledger, never from the in-range slice, so a
    // printed statement opens on the balance the customer carried into the
    // range instead of restarting them at zero.
    const ledgerRows = buildCustomerLedgerRows(customerTxnsInRange, data.customerTransactions).map((row) => ({ ...row, customerName: customerNameOf(data.customers, row.customerId) }))

    return [
      // ---------------------------------------------------------- production
      {
        id: 'import',
        group: 'Production',
        name: 'Import Report',
        description: 'Every raw material receipt in the range, with ship, truck and net weight.',
        icon: Ship,
        count: importsInRange.length,
        build: () => ({
          title: 'Import Report',
          subtitle: rangeLabel,
          columns: [
            { key: 'date', label: 'Date' },
            { key: 'product', label: 'Product' },
            { key: 'ship', label: 'Ship' },
            { key: 'truck', label: 'Truck' },
            { key: 'gross', label: 'Gross (kg)', align: 'right' },
            { key: 'tare', label: 'Tare (kg)', align: 'right' },
            { key: 'net', label: 'Net (kg)', align: 'right' },
            { key: 'netTon', label: 'TON', align: 'right' },
            { key: 'price', label: 'Price/Ton', align: 'right' },
            { key: 'value', label: 'Value', align: 'right' },
          ],
          rows: importsInRange.map((row) => ({
            date: formatDate(row.date),
            product: row.productName,
            ship: row.shipName ?? '',
            truck: row.truckNo ?? '',
            gross: formatNumber(row.grossWeightKg),
            tare: formatNumber(row.tareWeightKg),
            net: formatNumber(row.netWeightKg),
            netTon: formatTons(row.netWeightTon),
            price: row.pricePerTon ? formatCurrency(row.pricePerTon) : '—',
            value: row.value ? formatCurrency(row.value) : '—',
          })),
          totals: {
            date: 'Total',
            gross: formatNumber(importsInRange.reduce((s, r) => s + r.grossWeightKg, 0)),
            tare: formatNumber(importsInRange.reduce((s, r) => s + r.tareWeightKg, 0)),
            net: formatNumber(importsInRange.reduce((s, r) => s + r.netWeightKg, 0)),
            netTon: formatTons(importsInRange.reduce((s, r) => s + r.netWeightTon, 0)),
            value: formatCurrency(importsInRange.reduce((s, r) => s + (r.value ?? 0), 0)),
          },
        }),
      },
      {
        id: 'import-by-product',
        group: 'Production',
        name: 'Product-wise Import',
        description: 'Net tons imported per product in the range.',
        icon: Ship,
        count: importProductTotals.filter((p) => p.entryCount > 0).length,
        build: () => ({
          title: 'Product-wise Import',
          subtitle: rangeLabel,
          columns: [
            { key: 'product', label: 'Product' },
            { key: 'entries', label: 'Entries', align: 'right' },
            { key: 'netTon', label: 'Net (Ton)', align: 'right' },
          ],
          rows: importProductTotals.map((p) => ({ product: p.productName, entries: String(p.entryCount), netTon: formatTons(p.netTon) })),
          totals: {
            product: 'Total',
            entries: String(importProductTotals.reduce((s, p) => s + p.entryCount, 0)),
            netTon: formatTons(importProductTotals.reduce((s, p) => s + p.netTon, 0)),
          },
        }),
      },
      {
        id: 'production',
        group: 'Production',
        name: 'Production Report',
        description: 'Every mesh-wise bagging entry in the range.',
        icon: Boxes,
        count: productionInRange.length,
        build: () => {
          const rows = productionInRange.map((entry) => {
            const bagKg = bagKgOf(data.meshSizes, entry.meshId)
            const kg = entry.bags * bagKg
            return {
              date: formatDate(entry.date),
              product: productNameOf(data.products, entry.productId),
              mesh: meshSizeNameOf(data.meshSizes, entry.meshId),
              bagKg: String(bagKg),
              bags: formatNumber(entry.bags),
              kg: formatNumber(kg),
              ton: formatTons(kg / 1000),
            }
          })
          return {
            title: 'Production Report',
            subtitle: rangeLabel,
            columns: [
              { key: 'date', label: 'Date' },
              { key: 'product', label: 'Limestone' },
              { key: 'mesh', label: 'Mesh' },
              { key: 'bagKg', label: 'Bag Weight', align: 'right' },
              { key: 'bags', label: 'Production (Bags)', align: 'right' },
              { key: 'kg', label: 'Production (KG)', align: 'right' },
              { key: 'ton', label: 'Production (Ton)', align: 'right' },
            ],
            rows,
            totals: {
              date: 'Total',
              bags: formatNumber(productionInRange.reduce((s, e) => s + e.bags, 0)),
              kg: formatNumber(productionInRange.reduce((s, e) => s + e.bags * bagKgOf(data.meshSizes, e.meshId), 0)),
              ton: formatTons(productionInRange.reduce((s, e) => s + (e.bags * bagKgOf(data.meshSizes, e.meshId)) / 1000, 0)),
            },
          }
        },
      },
      {
        id: 'stock',
        group: 'Production',
        name: 'Stock Report',
        description: 'Available stock for every limestone × mesh combination, as it stands now.',
        icon: Boxes,
        count: stock.filter((s) => productFilter === ALL || s.productId === productFilter).length,
        build: () => {
          const rows = stock.filter((s) => productFilter === ALL || s.productId === productFilter)
          return {
            title: 'Stock Report',
            subtitle: `As at ${formatDateLong(todayISO())}`,
            columns: [
              { key: 'product', label: 'Limestone' },
              { key: 'mesh', label: 'Mesh' },
              { key: 'bagKg', label: 'Bag Weight', align: 'right' },
              { key: 'bags', label: 'Stock (Bags)', align: 'right' },
              { key: 'kg', label: 'Stock (KG)', align: 'right' },
              { key: 'ton', label: 'Stock (Ton)', align: 'right' },
            ],
            rows: rows.map((s) => ({
              product: s.productName,
              mesh: s.meshName,
              bagKg: String(s.bagKg),
              bags: formatNumber(s.stockBags),
              kg: formatNumber(s.stockKg),
              ton: formatTons(s.stockTon),
            })),
            totals: {
              product: 'Total',
              bags: formatNumber(totalStockBags(rows)),
              ton: formatTons(totalStockTon(rows)),
            },
          }
        },
      },
      {
        id: 'raw-material-stock',
        group: 'Production',
        name: 'Raw Material Stock',
        description: 'Current shipment cycle — opening, received, used and closing — per limestone, plus the all-time Raw Product Balance (imported − finished sold by billable TON − direct raw sales − wastage) and average cost.',
        icon: Ship,
        count: rawStock.filter((s) => productFilter === ALL || s.productId === productFilter).length,
        build: () => {
          const rows = rawStock.filter((s) => productFilter === ALL || s.productId === productFilter)
          return {
            title: 'Raw Material Stock',
            subtitle: `As at ${formatDateLong(todayISO())} — each limestone's current shipment cycle`,
            columns: [
              { key: 'product', label: 'Limestone' },
              { key: 'opening', label: 'Opening (Ton)', align: 'right' },
              { key: 'received', label: 'Received (Ton)', align: 'right' },
              { key: 'used', label: 'Used (Ton)', align: 'right' },
              { key: 'rawSold', label: 'Raw Sold (Ton)', align: 'right' },
              { key: 'closing', label: 'Closing / Available (Ton)', align: 'right' },
              { key: 'imported', label: 'Imported All-Time (Ton)', align: 'right' },
              { key: 'finishedSold', label: 'Finished Sold, Billable (Ton)', align: 'right' },
              { key: 'balance', label: 'Current Raw Product Balance (Ton)', align: 'right' },
              { key: 'avgCost', label: 'Avg. Cost/Ton', align: 'right' },
            ],
            rows: rows.map((s) => ({
              product: s.productName,
              opening: formatTons(s.openingTon),
              received: formatTons(s.receivedTon),
              used: formatTons(s.consumedTon),
              rawSold: formatTons(s.cycleRawSaleTon),
              closing: formatTons(s.closingTon),
              imported: formatTons(s.importedTon),
              finishedSold: formatTons(s.finishedSaleTon),
              balance: formatTons(s.rawProductBalanceTon),
              avgCost: s.averageCostPerTon ? formatCurrency(s.averageCostPerTon) : '—',
            })),
            totals: {
              product: 'Total',
              opening: formatTons(rows.reduce((s, r) => s + r.openingTon, 0)),
              received: formatTons(rows.reduce((s, r) => s + r.receivedTon, 0)),
              used: formatTons(rows.reduce((s, r) => s + r.consumedTon, 0)),
              rawSold: formatTons(rows.reduce((s, r) => s + r.cycleRawSaleTon, 0)),
              closing: formatTons(rows.reduce((s, r) => s + r.closingTon, 0)),
              imported: formatTons(rows.reduce((s, r) => s + r.importedTon, 0)),
              finishedSold: formatTons(rows.reduce((s, r) => s + r.finishedSaleTon, 0)),
              balance: formatTons(rows.reduce((s, r) => s + r.rawProductBalanceTon, 0)),
            },
          }
        },
      },
      {
        id: 'shipment-history',
        group: 'Production',
        name: 'Shipment History',
        description: 'Every raw material inventory cycle — one row per shipment, not per import — with status: open or closed.',
        icon: Ship,
        count: shipmentCycleRows.filter((c) => productFilter === ALL || c.productId === productFilter).length,
        build: () => {
          const cycles = shipmentCycleRows.filter((c) => productFilter === ALL || c.productId === productFilter)
          return {
            title: 'Shipment History',
            subtitle: rangeLabel,
            columns: [
              { key: 'id', label: 'Shipment ID' },
              { key: 'product', label: 'Raw Material' },
              { key: 'date', label: 'Opened / Received Date' },
              { key: 'received', label: 'Total Received (Ton)', align: 'right' },
              { key: 'opening', label: 'Opening (Ton)', align: 'right' },
              { key: 'consumed', label: 'Consumed (Ton)', align: 'right' },
              { key: 'wastage', label: 'Wastage (Ton)', align: 'right' },
              { key: 'rawSold', label: 'Raw Sold (Ton)', align: 'right' },
              { key: 'closing', label: 'Closing (Ton)', align: 'right' },
              { key: 'status', label: 'Status' },
            ],
            rows: cycles
              .filter((c) => isWithin(c.openedOn, from, to))
              .map((c) => ({
                id: `#${c.id}`,
                date: formatDate(c.openedOn),
                product: c.productName,
                received: formatTons(c.receivedTon),
                opening: formatTons(c.openingTon),
                consumed: formatTons(c.consumedTon),
                wastage: formatTons(c.wastageTon),
                rawSold: formatTons(c.rawSaleTon),
                closing: formatTons(c.closingTon),
                status: c.status === 'closed' ? 'Closed' : 'Open',
              })),
          }
        },
      },
      {
        id: 'wastage',
        group: 'Production',
        name: 'Wastage Report',
        description: 'Every raw material wastage entry in the range.',
        icon: Ship,
        count: wastageInRange.length,
        build: () => ({
          title: 'Wastage Report',
          subtitle: rangeLabel,
          columns: [
            { key: 'date', label: 'Date' },
            { key: 'product', label: 'Product' },
            { key: 'qtyKg', label: 'Quantity (kg)', align: 'right' },
            { key: 'qtyTon', label: 'Quantity (Ton)', align: 'right' },
            { key: 'reason', label: 'Reason' },
          ],
          rows: wastageInRange.map((row) => ({
            date: formatDate(row.date),
            product: row.productName,
            qtyKg: formatNumber(row.quantityKg),
            qtyTon: formatTons(row.quantityTon),
            reason: row.reason ?? '—',
          })),
          totals: {
            date: 'Total',
            qtyKg: formatNumber(wastageInRange.reduce((s, r) => s + r.quantityKg, 0)),
            qtyTon: formatTons(wastageInRange.reduce((s, r) => s + r.quantityTon, 0)),
          },
        }),
      },

      // ---------------------------------------------------------- sales
      {
        id: 'sales',
        group: 'Sales',
        name: 'Sales Report',
        description: 'Every invoice in the range — type, product, mesh, billable TON, paid and due. Use the Sale type filter for finished product, raw material or all.',
        icon: Receipt,
        count: salesInRange.length,
        build: () => ({
          title: saleTypeFilter === ALL ? 'Sales Report' : `${SALE_TYPE_LABEL[saleTypeFilter]} Sales Report`,
          subtitle: rangeLabel,
          meta: [
            { label: 'Total TON sold', value: `${formatTons(countedSalesInRange.reduce((s, r) => s + r.totalWeightTon, 0))} Ton` },
            { label: 'Total invoices', value: String(countedSalesInRange.length) },
          ],
          columns: [
            { key: 'invoice', label: 'Invoice' },
            { key: 'date', label: 'Date' },
            { key: 'customer', label: 'Customer' },
            { key: 'type', label: 'Type' },
            { key: 'truck', label: 'Truck' },
            { key: 'product', label: 'Product' },
            { key: 'mesh', label: 'Mesh / Size' },
            { key: 'ton', label: 'Billable TON', align: 'right' },
            { key: 'total', label: 'Total', align: 'right' },
            { key: 'paid', label: 'Paid', align: 'right' },
            { key: 'due', label: 'Due', align: 'right' },
            // Recorded beside the sale — not part of Total, Paid or Due.
            { key: 'transport', label: 'Transport', align: 'right' },
            { key: 'status', label: 'Status' },
          ],
          rows: salesInRange.map((s) => ({
            invoice: s.invoiceNo,
            date: formatDate(s.date),
            customer: s.customerName,
            type: SALE_TYPE_LABEL[saleTypeOf(s)],
            truck: s.truckNo ?? '—',
            product: s.items.length === 1 ? s.items[0].productName : s.items.length > 1 ? 'Multiple' : '—',
            mesh: s.items.length === 1 ? s.items[0].meshSizeName : s.items.length > 1 ? 'Multiple' : '—',
            ton: formatTons(s.totalWeightTon),
            total: formatCurrency(s.totalAmount),
            paid: formatCurrency(s.amountPaid),
            due: formatCurrency(s.amountDue),
            transport: s.transportCost ? formatTransportCost(s.transportCost) : '—',
            status: SALE_STATUS_LABEL[s.status],
          })),
          totals: {
            // Reversed rows are listed above but not counted here.
            invoice: `Total (${countedSalesInRange.length})`,
            ton: `${formatTons(countedSalesInRange.reduce((s, r) => s + r.totalWeightTon, 0))} Ton`,
            total: formatCurrency(countedSalesInRange.reduce((s, r) => s + r.totalAmount, 0)),
            paid: formatCurrency(countedSalesInRange.reduce((s, r) => s + r.amountPaid, 0)),
            due: formatCurrency(countedSalesInRange.reduce((s, r) => s + r.amountDue, 0)),
            transport: formatTransportCost(countedSalesInRange.reduce((s, r) => s + (r.transportCost ?? 0), 0)),
          },
          ...(salesInRange.some((s) => s.transportCost)
            ? { footnote: 'Transport cost is recorded separately and is not included in Total, Paid or Due.' }
            : {}),
        }),
      },
      {
        id: 'raw-material-sales',
        group: 'Sales',
        name: 'Raw Material Sales',
        description: 'Raw limestone sold straight from the yard — material, truck and net weight per sale.',
        icon: Scale,
        count: countedRawSalesInRange.length,
        build: () => {
          // Same rows, columns and totals as the Truck-wise report — plus the
          // confidential Rate/Amount, only for users who may see Rate/TON.
          const rows = truckWeightRows(countedRawSalesInRange)
          const summaries = new Map(countedRawSalesInRange.map((s) => [s.id, s]))
          return truckWeightReportPayload({
            title: 'Raw Material Sales',
            subtitle: rangeLabel,
            rows,
            saleType: 'raw_material',
            ...(canViewRate
              ? {
                  extraColumns: [
                    { key: 'rate', label: 'Rate / Ton', align: 'right' as const },
                    { key: 'amount', label: 'Amount', align: 'right' as const },
                  ],
                  extraCells: (row) => ({
                    rate: formatCurrency(summaries.get(row.saleId)?.items[0]?.ratePerTon),
                    amount: formatCurrency(summaries.get(row.saleId)?.totalAmount),
                  }),
                  extraTotals: { amount: formatCurrency(countedRawSalesInRange.reduce((t, s) => t + s.totalAmount, 0)) },
                }
              : {}),
          })
        },
      },
      {
        id: 'sales-by-product',
        group: 'Sales',
        name: 'Product-wise Sales',
        description: 'Revenue and weight sold per product in the range.',
        icon: Boxes,
        count: salesByProduct(countedSalesInRange).length,
        build: () => {
          const rows = salesByProduct(countedSalesInRange)
          return {
            title: 'Product-wise Sales',
            subtitle: rangeLabel,
            columns: [
              { key: 'product', label: 'Product' },
              { key: 'weight', label: 'Weight (Ton)', align: 'right' },
              { key: 'amount', label: 'Amount', align: 'right' },
            ],
            rows: rows.map((r) => ({ product: r.productName, weight: formatTons(r.weightTon), amount: formatCurrency(r.amount) })),
            totals: { product: 'Total', weight: formatTons(rows.reduce((s, r) => s + r.weightTon, 0)), amount: formatCurrency(rows.reduce((s, r) => s + r.amount, 0)) },
          }
        },
      },
      {
        id: 'sales-by-customer',
        group: 'Sales',
        name: 'Customer-wise Sales',
        description: 'Invoices, TON sold, amount, paid and due per customer in the range (§6).',
        icon: Users,
        count: salesByCustomer(countedSalesInRange).length,
        build: () => {
          const rows = salesByCustomer(countedSalesInRange)
          return {
            title: 'Customer-wise Sales',
            subtitle: rangeLabel,
            columns: [
              { key: 'customer', label: 'Customer' },
              { key: 'count', label: 'Invoices', align: 'right' },
              { key: 'ton', label: 'TON Sold', align: 'right' },
              { key: 'amount', label: 'Amount', align: 'right' },
              { key: 'paid', label: 'Paid', align: 'right' },
              { key: 'due', label: 'Due', align: 'right' },
            ],
            rows: rows.map((r) => ({
              customer: r.customerName,
              count: String(r.count),
              ton: formatTons(r.weightTon),
              amount: formatCurrency(r.amount),
              paid: formatCurrency(r.paid),
              due: formatCurrency(r.due),
            })),
            totals: {
              customer: 'Total',
              count: String(rows.reduce((s, r) => s + r.count, 0)),
              ton: formatTons(rows.reduce((s, r) => s + r.weightTon, 0)),
              amount: formatCurrency(rows.reduce((s, r) => s + r.amount, 0)),
              paid: formatCurrency(rows.reduce((s, r) => s + r.paid, 0)),
              due: formatCurrency(rows.reduce((s, r) => s + r.due, 0)),
            },
          }
        },
      },
      {
        id: 'sales-by-truck',
        group: 'Sales',
        name: 'Truck-wise Sales',
        description: 'Every sale on a truck — finished product and raw material — with the net weight recorded at billing (KG and TON). Use the Sale type filter for one kind or both.',
        icon: Truck,
        count: truckSalesInRange.length,
        build: () =>
          truckWeightReportPayload({
            title: saleTypeFilter === ALL ? 'Truck-wise Sales' : `Truck-wise Sales — ${SALE_TYPE_LABEL[saleTypeFilter]}`,
            subtitle: rangeLabel,
            rows: truckWeightRows(truckSalesInRange),
            saleType: saleTypeFilter === ALL ? undefined : saleTypeFilter,
          }),
      },
      {
        id: 'sales-by-mesh',
        group: 'Sales',
        name: 'Mesh-wise Sales',
        description: 'Revenue and weight per mesh size in the range.',
        icon: Scale,
        count: salesByMeshSize(countedSalesInRange).length,
        build: () => {
          const rows = salesByMeshSize(countedSalesInRange)
          return {
            title: 'Mesh-wise Sales',
            subtitle: rangeLabel,
            columns: [
              { key: 'mesh', label: 'Mesh / Size' },
              { key: 'bags', label: 'Bags', align: 'right' },
              { key: 'weight', label: 'Weight (Ton)', align: 'right' },
              { key: 'amount', label: 'Amount', align: 'right' },
            ],
            rows: rows.map((r) => ({ mesh: r.meshSizeName, bags: formatNumber(r.bags), weight: formatTons(r.weightTon), amount: formatCurrency(r.amount) })),
            totals: {
              mesh: 'Total',
              bags: formatNumber(rows.reduce((s, r) => s + r.bags, 0)),
              weight: formatTons(rows.reduce((s, r) => s + r.weightTon, 0)),
              amount: formatCurrency(rows.reduce((s, r) => s + r.amount, 0)),
            },
          }
        },
      },

      // ---------------------------------------------------------- customer
      {
        id: 'outstanding',
        group: 'Customer',
        name: 'Customer Outstanding',
        description: 'Every customer with a due balance, highest first.',
        icon: Wallet,
        count: outstanding.length,
        build: () => ({
          title: 'Customer Outstanding',
          subtitle: `As at ${formatDateLong(todayISO())}`,
          columns: [
            { key: 'customer', label: 'Customer' },
            { key: 'due', label: 'Total due', align: 'right' },
          ],
          rows: outstanding.map((c) => ({ customer: c.customer.name, due: formatCurrency(c.totals.totalDue) })),
          totals: { customer: 'Total', due: formatCurrency(outstanding.reduce((s, c) => s + c.totals.totalDue, 0)) },
          balance: (() => {
            const total = outstanding.reduce((s, c) => s + c.totals.totalDue, 0)
            return { label: 'Total Due Amount', amount: formatCurrency(total), words: amountToWords(total) }
          })(),
        }),
      },
      {
        id: 'advance',
        group: 'Customer',
        name: 'Customer Advance',
        description: 'Every customer holding unused advance.',
        icon: PiggyBank,
        count: withAdvance.length,
        build: () => ({
          title: 'Customer Advance',
          subtitle: `As at ${formatDateLong(todayISO())}`,
          columns: [
            { key: 'customer', label: 'Customer' },
            { key: 'advance', label: 'Available advance', align: 'right' },
          ],
          rows: withAdvance.map((c) => ({ customer: c.customer.name, advance: formatCurrency(c.totals.availableAdvance) })),
          totals: { customer: 'Total', advance: formatCurrency(withAdvance.reduce((s, c) => s + c.totals.availableAdvance, 0)) },
          balance: (() => {
            const total = withAdvance.reduce((s, c) => s + c.totals.availableAdvance, 0)
            return { label: 'Total Advance Amount', amount: formatCurrency(total), words: amountToWords(total) }
          })(),
        }),
      },
      {
        id: 'credit-sales',
        group: 'Customer',
        name: 'Credit Sales',
        description: 'Invoices in the range that are not yet fully paid.',
        icon: Receipt,
        count: creditSales.length,
        build: () => ({
          title: 'Credit Sales',
          subtitle: rangeLabel,
          columns: [
            { key: 'invoice', label: 'Invoice' },
            { key: 'customer', label: 'Customer' },
            { key: 'total', label: 'Total', align: 'right' },
            { key: 'paid', label: 'Paid', align: 'right' },
            { key: 'due', label: 'Due', align: 'right' },
          ],
          rows: creditSales.map((s) => ({
            invoice: s.invoiceNo,
            customer: s.customerName,
            total: formatCurrency(s.totalAmount),
            paid: formatCurrency(s.amountPaid),
            due: formatCurrency(s.amountDue),
          })),
          totals: { invoice: `Total (${creditSales.length})`, due: formatCurrency(creditSales.reduce((s, r) => s + r.amountDue, 0)) },
        }),
      },
      {
        id: 'cash-in',
        group: 'Customer',
        name: 'Cash In Report',
        description: 'Every payment collected in the range, with method.',
        icon: Wallet,
        count: paymentsInRange.length,
        build: () => ({
          title: 'Cash In Report',
          subtitle: rangeLabel,
          columns: [
            { key: 'date', label: 'Date' },
            { key: 'customer', label: 'Customer' },
            { key: 'amount', label: 'Amount', align: 'right' },
            { key: 'reference', label: 'Reference' },
            { key: 'method', label: 'Payment Method' },
          ],
          rows: paymentsInRange.map((t) => ({
            date: formatDate(t.date),
            customer: customerNameOf(data.customers, t.customerId),
            amount: formatCurrency(t.credit),
            reference: t.reference,
            method: t.method ?? '—',
          })),
          totals: { date: 'Total', amount: formatCurrency(paymentsInRange.reduce((s, t) => s + t.credit, 0)) },
        }),
      },
      {
        id: 'customer-ledger',
        group: 'Customer',
        name: 'Customer Ledger',
        description: 'Every customer transaction in the range, in order.',
        icon: BookText,
        count: ledgerRows.length,
        build: () => ({
          title: 'Customer Ledger',
          subtitle: rangeLabel,
          // The balance the range opens on, so a date-filtered statement is
          // read against the position carried into it rather than as if the
          // customer started from zero.
          meta: [
            {
              label: 'Opening balance',
              value: formatCustomerBalance(
                openingBalanceTotal(
                  data.customerTransactions,
                  from || undefined,
                  customerFilter === ALL ? undefined : customerFilter,
                ),
              ),
            },
            {
              label: 'Closing balance',
              value: formatCustomerBalance(ledgerRows[0]?.balance ?? 0),
            },
          ],
          columns: [
            { key: 'date', label: 'Date' },
            { key: 'reference', label: 'Reference' },
            { key: 'customer', label: 'Customer' },
            { key: 'description', label: 'Description' },
            { key: 'debit', label: 'Debit', align: 'right' },
            { key: 'credit', label: 'Credit', align: 'right' },
            { key: 'balance', label: 'Balance', align: 'right' },
          ],
          rows: [...ledgerRows].reverse().map((r) => ({
            date: formatDate(r.date),
            reference: r.reference,
            customer: r.customerName,
            description: r.description,
            debit: r.debit > 0 ? formatCurrency(r.debit) : '',
            credit: r.credit > 0 ? formatCurrency(r.credit) : '',
            // Signed, and named: a negative balance is Advance, never a
            // positive figure that lost its direction on the way to the page.
            balance: formatCustomerBalance(r.balance),
          })),
        }),
      },

      // ---------------------------------------------------------- company finance
      {
        id: 'pnl',
        group: 'Company Finance',
        name: 'Profit & Loss',
        description: `Computed sales, cost of goods sold and net profit for every month of ${year}.`,
        icon: TrendingUp,
        count: 12,
        build: () => ({
          title: `Profit & Loss — ${year}`,
          subtitle: 'Monthly summary — computed from sales, raw material cost and the Cash & Bank Ledger',
          meta: [
            { label: 'Year sales', value: formatCurrency(profitTotals.totalSales) },
            { label: 'Gross profit', value: formatCurrency(profitTotals.grossProfit) },
            { label: 'Net profit', value: formatCurrency(profitTotals.netProfit) },
          ],
          columns: [
            { key: 'month', label: 'Month' },
            { key: 'sales', label: 'Sales', align: 'right' },
            { key: 'cogs', label: 'COGS', align: 'right' },
            { key: 'gross', label: 'Gross Profit', align: 'right' },
            { key: 'expenses', label: 'Company Costs', align: 'right' },
            { key: 'net', label: 'Net Profit', align: 'right' },
          ],
          rows: profitYear.map((month) => ({
            month: MONTHS[month.monthIndex] ?? '',
            sales: formatNumber(month.totalSales),
            cogs: formatNumber(month.costOfGoodsSold),
            gross: formatNumber(month.grossProfit),
            expenses: formatNumber(month.totalExpenses),
            net: formatNumber(month.netProfit),
          })),
          totals: {
            month: 'Year total',
            sales: formatNumber(profitTotals.totalSales),
            cogs: formatNumber(profitTotals.costOfGoodsSold),
            gross: formatNumber(profitTotals.grossProfit),
            expenses: formatNumber(profitTotals.totalExpenses),
            net: formatNumber(profitTotals.netProfit),
          },
        }),
      },
      {
        id: 'pnl-categories',
        group: 'Company Finance',
        name: 'Company Costs by Category',
        description: `The expense categories selected as Company Costs, and their totals for ${year} — not individual Cash Out entries.`,
        icon: Wallet,
        count: companyCostsByCategory.length,
        build: () => ({
          title: `Company Costs by Category — ${year}`,
          subtitle: 'Each selected Cash Out category, summed for the year',
          meta: [{ label: 'Total company costs', value: formatCurrency(companyCostsByCategory.reduce((sum, r) => sum + r.amount, 0)) }],
          columns: [
            { key: 'category', label: 'Category' },
            { key: 'amount', label: 'Amount', align: 'right' },
          ],
          rows: companyCostsByCategory.map((row) => ({
            category: row.category,
            amount: formatNumber(row.amount),
          })),
          totals: {
            category: 'Total Company Costs',
            amount: formatNumber(companyCostsByCategory.reduce((sum, r) => sum + r.amount, 0)),
          },
        }),
      },
      {
        id: 'cash',
        group: 'Company Finance',
        name: 'Cash Ledger',
        description: 'Cash-account entries in the range, with running balance.',
        icon: Wallet,
        count: ledgerInRange.filter((row) => data.accounts.find((a) => a.id === row.accountId)?.kind === 'cash').length,
        build: () => {
          const cashAccountIds = data.accounts.filter((a) => a.kind === 'cash').map((a) => a.id)
          const rows = ledgerInRange.filter((row) => cashAccountIds.includes(row.accountId))
          return {
            title: 'Cash Ledger',
            subtitle: rangeLabel,
            meta: [{ label: 'Cash in hand', value: formatCurrency(balanceTotals.cash) }],
            columns: ledgerColumns,
            rows: [...rows].reverse().map(ledgerRow),
            totals: {
              date: 'Total',
              in: formatCurrency(rows.filter((r) => r.direction === 'in').reduce((s, r) => s + r.amount, 0)),
              out: formatCurrency(rows.filter((r) => r.direction === 'out').reduce((s, r) => s + r.amount, 0)),
              balance: formatCurrency(balanceTotals.cash),
            },
          }
        },
      },
      {
        id: 'bank',
        group: 'Company Finance',
        name: 'Bank Ledger',
        description: 'Bank-account entries in the range, with running balance.',
        icon: Landmark,
        count: ledgerInRange.filter((row) => data.accounts.find((a) => a.id === row.accountId)?.kind === 'bank').length,
        build: () => {
          const bankAccountIds = data.accounts.filter((a) => a.kind === 'bank').map((a) => a.id)
          const rows = ledgerInRange.filter((row) => bankAccountIds.includes(row.accountId))
          return {
            title: 'Bank Ledger',
            subtitle: rangeLabel,
            meta: [{ label: 'Total in banks', value: formatCurrency(balanceTotals.bank) }],
            columns: ledgerColumns,
            rows: [...rows].reverse().map(ledgerRow),
            totals: {
              date: 'Total',
              in: formatCurrency(rows.filter((r) => r.direction === 'in').reduce((s, r) => s + r.amount, 0)),
              out: formatCurrency(rows.filter((r) => r.direction === 'out').reduce((s, r) => s + r.amount, 0)),
              balance: formatCurrency(balanceTotals.bank),
            },
          }
        },
      },
      {
        id: 'closings',
        group: 'Company Finance',
        name: 'Monthly Closing',
        description: 'Every frozen cash & bank month-end snapshot on record.',
        icon: BarChart3,
        count: data.ledgerClosings.length,
        build: () => ({
          title: 'Monthly Closing Summary',
          subtitle: 'All frozen snapshots',
          columns: [
            { key: 'month', label: 'Month' },
            { key: 'in', label: 'Money in', align: 'right' },
            { key: 'out', label: 'Money out', align: 'right' },
            { key: 'total', label: 'Closing position', align: 'right' },
            { key: 'closedAt', label: 'Closed on' },
          ],
          rows: [...data.ledgerClosings]
            .sort((a, b) => (a.monthKey < b.monthKey ? 1 : -1))
            .map((closing) => ({
              month: `${closing.month} ${closing.year}`,
              in: formatCurrency(closing.monthIn),
              out: formatCurrency(closing.monthOut),
              total: formatCurrency(closing.grandTotal),
              closedAt: formatDate(closing.closedAt.slice(0, 10)),
            })),
        }),
      },
    ]

    function ledgerRow(row: (typeof ledgerInRange)[number]) {
      return {
        date: formatDate(row.date),
        details: row.details || '—',
        account: row.accountName,
        category: row.category,
        in: row.direction === 'in' ? formatCurrency(row.amount) : '',
        out: row.direction === 'out' ? formatCurrency(row.amount) : '',
        balance: formatCurrency(row.balance),
      }
    }
  }, [data, importsInRange, productionInRange, allSales, salesInRange, ledgerInRange, customerTxnsInRange, rangeLabel, year, to, rawSales, finishedSales, countedSalesInRange, countedRawSalesInRange, truckSalesInRange, canViewRate, saleTypeFilter])

  // ---------------------------------------------------------------- export

  const exportCsv = (report: ReportDefinition) => {
    const csv = printPayloadToCsv(report.build())
    downloadTextFile(`${report.name.replace(/\s+/g, '-').toLowerCase()}-${from}-to-${to}.csv`, csv, 'text/csv;charset=utf-8;')
    toast.success('Report exported', { description: `${report.name} saved as CSV.` })
  }

  const spendBreakdown = useMemo(() => categoryBreakdown(data.transactions, 'out', { from, to }).slice(0, 8), [data.transactions, from, to])
  const monthNet = useMemo(() => monthMovement(data.transactions, to.slice(0, 7)), [data.transactions, to])

  const nothingRecorded =
    data.rawMaterialImports.length === 0 &&
    data.productionEntries.length === 0 &&
    data.sales.length === 0 &&
    data.transactions.length === 0

  usePageHeader({
    title: 'Reports',
    description: nothingRecorded ? undefined : 'Pick a date range and filters, then print a document or export a spreadsheet.',
  })

  if (loading) return <PageSkeleton />

  if (nothingRecorded) {
    return (
      <div>
        <Section>
          <EmptyState
            icon={FileText}
            size="lg"
            title="Nothing to report yet"
            description="Reports are built from your production entries, sales and ledger transactions. Record a few and they will appear here, ready to print or export."
          />
        </Section>
      </div>
    )
  }

  const groups: ReportDefinition['group'][] = ['Production', 'Sales', 'Customer', 'Company Finance']

  return (
    <div>

      <Section title="Date range and filters" className="mb-4">
        <div className="max-w-sm">
          <label htmlFor="report-date-range" className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Date range</label>
          <DateRangePicker id="report-date-range" from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t) }} />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {[
            { label: 'Today', from: todayISO(), to: todayISO() },
            { label: 'This week', from: firstDayOfWeek(), to: todayISO() },
            { label: 'This month', from: firstDayOfMonth(thisYear, thisMonth), to: todayISO() },
            { label: 'Last month', from: firstDayOfMonth(thisYear, thisMonth - 1), to: lastDayOfMonth(thisYear, thisMonth - 1) },
            { label: 'This year', from: firstDayOfMonth(thisYear, 0), to: todayISO() },
          ].map((preset) => (
            <Button key={preset.label} variant="outline" size="sm" onClick={() => { setFrom(preset.from); setTo(preset.to) }}>
              {preset.label}
            </Button>
          ))}

          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => setShowMoreFilters((v) => !v)}
            aria-expanded={showMoreFilters}
          >
            {showMoreFilters ? 'Fewer filters' : 'More filters'}
            {!showMoreFilters && activeSecondaryFilters > 0 && (
              <Badge variant="primary" className="ml-0.5">{activeSecondaryFilters}</Badge>
            )}
            <ChevronDown className={cn('transition-transform', showMoreFilters && 'rotate-180')} />
          </Button>
        </div>

        {showMoreFilters && (
          <div className="mt-3 grid gap-3 border-t border-dashed border-border pt-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Product</label>
              <Select value={productFilter} onValueChange={setProductFilter}>
                <SelectTrigger><SelectValue placeholder="All products" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All products</SelectItem>
                  {data.products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Customer</label>
              <Select value={customerFilter} onValueChange={setCustomerFilter}>
                <SelectTrigger><SelectValue placeholder="All customers" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All customers</SelectItem>
                  {data.customers.map((c) => <SelectItem key={c.id} value={c.id}>{customerDisplayLabel(c)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Payment status</label>
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as PaymentStatus | typeof ALL)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All statuses</SelectItem>
                  <SelectItem value="paid">Paid</SelectItem>
                  <SelectItem value="advance">No due · Advance</SelectItem>
                  <SelectItem value="partial">Partial</SelectItem>
                  <SelectItem value="due">Due</SelectItem>
                  <SelectItem value="reversed">Reversed</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Account</label>
              <Select value={accountFilter} onValueChange={setAccountFilter}>
                <SelectTrigger><SelectValue placeholder="All accounts" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All accounts</SelectItem>
                  {data.accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Sale type</label>
              <Select value={saleTypeFilter} onValueChange={(v) => setSaleTypeFilter(v as SaleType | typeof ALL)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All sales</SelectItem>
                  <SelectItem value="finished_product">{SALE_TYPE_LABEL.finished_product} sales</SelectItem>
                  <SelectItem value="raw_material">{SALE_TYPE_LABEL.raw_material} sales</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label htmlFor="report-truck" className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Truck number</label>
              <Input id="report-truck" placeholder="Any truck" value={truckFilter} onChange={(e) => setTruckFilter(e.target.value)} />
            </div>
            <div>
              <label htmlFor="report-year" className="mb-1.5 block text-2xs font-semibold uppercase tracking-wider text-muted-foreground">P&amp;L year</label>
              <Input id="report-year" type="number" min={2000} max={2100} value={year} onChange={(e) => setYear(Number(e.target.value))} />
            </div>
          </div>
        )}
      </Section>

      {groups.map((group) => {
        const groupReports = reports.filter((r) => r.group === group)
        if (groupReports.length === 0) return null

        return (
          <div key={group} className="mb-5">
            <h2 className="mb-2 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">{group} Reports</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {groupReports.map((report) => (
                <div key={report.id} className="flex flex-col rounded-xl border border-border bg-card p-4 shadow-card transition-shadow hover:shadow-raised">
                  <div className="flex items-start gap-3">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-700">
                      <report.icon className="h-4 w-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-[0.875rem] font-semibold leading-tight">{report.name}</h3>
                      <p className="mt-1 text-2xs leading-relaxed text-muted-foreground">{report.description}</p>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
                    <Badge variant={report.count > 0 ? 'outline' : 'destructive'}>{report.count > 0 ? `${report.count} rows` : 'No data'}</Badge>
                    <ExportMenu
                      onCsv={() => exportCsv(report)}
                      onPdf={() => print(report.build())}
                      disabled={report.count === 0}
                      className="border border-primary-700"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      })}

      {spendBreakdown.length > 0 && (
        <Section title="Where the money went" description={`Spending by category · ${rangeLabel}`}>
          <ul className="space-y-2">
            {spendBreakdown.map((entry) => {
              const largest = spendBreakdown[0]?.amount ?? 1
              const share = (entry.amount / largest) * 100

              return (
                <li key={entry.category}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-[0.8125rem]">
                    <span className="truncate">{entry.category}</span>
                    <span className="shrink-0 font-mono tabular font-medium">
                      {formatCurrency(entry.amount)}
                      <span className="ml-1.5 text-2xs font-normal text-muted-foreground">{entry.count}×</span>
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                    <div className="h-full rounded-full bg-primary-600" style={{ width: `${Math.max(share, 2)}%` }} />
                  </div>
                </li>
              )
            })}
          </ul>

          <p className="mt-3 border-t border-dashed border-border pt-2.5 text-2xs text-muted-foreground">
            Net movement for {formatDateLong(to).slice(-8)}:{' '}
            <span className={`font-mono tabular font-semibold ${monthNet.net < 0 ? 'text-primary-700' : 'text-success-700'}`}>
              {formatCurrency(monthNet.net)}
            </span>{' '}
            · transfers between accounts are excluded, since they are neither income nor expenditure.
          </p>
        </Section>
      )}
    </div>
  )
}

const ledgerColumns = [
  { key: 'date', label: 'Date' },
  { key: 'details', label: 'Details' },
  { key: 'account', label: 'Account' },
  { key: 'category', label: 'Category' },
  { key: 'in', label: 'In', align: 'right' as const },
  { key: 'out', label: 'Out', align: 'right' as const },
  { key: 'balance', label: 'Balance', align: 'right' as const },
]
