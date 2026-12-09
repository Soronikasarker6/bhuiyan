import tradersLogo from '@/assets/traders-logo.webp'
import { tradersAuditService } from '@/services/api/auditService'
import { Suspense, lazy, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppLayout } from '@/layouts/AppLayout'
import { TradersDataProvider } from '@/features/traders/TradersData'
import { PageSkeleton } from '@/components/PageSkeleton'
import { PERMISSIONS } from '@/constants/permissions'
import { RequireAuth } from './RequireAuth'
import { RequirePermission } from './RequirePermission'

/**
 * Routes.
 *
 * Every page is lazy: an office clerk who only ever opens the ledger should
 * not download the charting library that the dashboard and reports need.
 *
 * `/login` plus a `RequireAuth` guard around everything else only exist in
 * the backend-connected build (`__OFFLINE__ === false`) — the offline
 * single-file build has no backend to sign in to, so it renders the exact
 * same route tree it always has. `RequirePermission` runs in both builds
 * (it's a no-op gate offline — see `usePermission`) so every route always
 * declares the permission it needs, once, in one place.
 *
 * The app used to open on the Dashboard at `/`. It now opens on `/dashboard`
 * — freeing up `/` for the public marketing site (`LandingPage`, backend
 * build only) — while the offline build, which has no public site to show,
 * still lands on the same Dashboard screen: nothing there matches `/dashboard`
 * literally except that one route, so a bare `/` just falls through to the
 * catch-all below and is bounced straight to it.
 */
const LandingPage = lazy(() => import('@/pages/LandingPage'))
const LoginPage = lazy(() => import('@/pages/LoginPage'))
const DashboardPage = lazy(() => import('@/pages/DashboardPage'))
const ImportPage = lazy(() => import('@/pages/ImportPage'))
const ProductionPage = lazy(() => import('@/pages/ProductionPage'))
const SalesPage = lazy(() => import('@/pages/SalesPage'))
const CustomersPage = lazy(() => import('@/pages/CustomersPage'))
const CustomerDetailPage = lazy(() => import('@/pages/CustomerDetailPage'))
const CustomerLedgerPage = lazy(() => import('@/pages/CustomerLedgerPage'))
const PaymentsPage = lazy(() => import('@/pages/PaymentsPage'))
const MoneyReceiptsPage = lazy(() => import('@/pages/MoneyReceiptsPage'))
const ProductsPage = lazy(() => import('@/pages/ProductsPage'))
const ProfitPage = lazy(() => import('@/pages/ProfitPage'))
const LedgerPage = lazy(() => import('@/pages/LedgerPage'))
const ClosingPage = lazy(() => import('@/pages/ClosingPage'))
const ReportsPage = lazy(() => import('@/pages/ReportsPage'))
const SettingsPage = lazy(() => import('@/pages/SettingsPage'))
const AuditHistoryPage = lazy(() => import('@/pages/AuditHistoryPage'))
const CustomerInternalLedgerPage = lazy(() => import('@/pages/CustomerInternalLedgerPage'))
const TradersLedgerPage = lazy(() => import('@/pages/TradersLedgerPage'))
const TradersDashboardPage = lazy(() => import('@/pages/traders/TradersDashboardPage'))
const TradersImportPage = lazy(() => import('@/pages/traders/TradersImportPage'))
const TradersExportPage = lazy(() => import('@/pages/traders/TradersExportPage'))
const TradersProductsPage = lazy(() => import('@/pages/traders/TradersProductsPage'))
const TradersCustomersPage = lazy(() => import('@/pages/traders/TradersCustomersPage'))
const TradersReportsPage = lazy(() => import('@/pages/traders/TradersReportsPage'))
const TradersMoneyReceiptsPage = lazy(() => import('@/pages/traders/TradersMoneyReceiptsPage'))
const TradersSettingsPage = lazy(() => import('@/pages/traders/TradersSettingsPage'))

const PUBLIC_TITLE = 'Bhuiyan Industry — Limestone Manufacturer in Demra, Dhaka'
const APP_TITLE = 'BHUIYAN INDUSTRY — Accounts & Production'
const TRADERS_TITLE = 'Import, Export & Accounts'

/**
 * index.html is written for the public homepage (title, description,
 * structured data). Every other route is the internal system: it gets its own
 * tab title and a `noindex`, so a login screen or an app page that a crawler
 * reaches anyway is never listed in search results. robots.txt asks crawlers
 * to stay out in the first place; this covers the ones that arrive regardless.
 */
function SeoForRoute() {
  const { pathname } = useLocation()
  const isPublic = !__OFFLINE__ && pathname === '/'

  useEffect(() => {
    document.title = isPublic ? PUBLIC_TITLE : pathname.startsWith('/bhuiyantraders') ? TRADERS_TITLE : APP_TITLE

    // Bhuiyan Traders pages show the Traders logo in the browser tab; every
    // other page keeps the Industry icon. The original href is remembered on
    // each <link> so switching back restores it exactly.
    const traders = pathname.startsWith('/bhuiyantraders')
    document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((link) => {
      if (!link.dataset.industryHref) {
        link.dataset.industryHref = link.href
        link.dataset.industryType = link.type
      }
      const href = traders ? tradersLogo : link.dataset.industryHref
      if (link.href !== new URL(href, document.baseURI).href) {
        link.href = href
        if (link.rel === 'icon') link.type = traders ? 'image/webp' : link.dataset.industryType ?? link.type
      }
    })

    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]')
    if (isPublic) {
      robots?.remove()
      return
    }
    if (!robots) {
      robots = document.createElement('meta')
      robots.name = 'robots'
      document.head.appendChild(robots)
    }
    robots.content = 'noindex, nofollow'
  }, [isPublic, pathname])

  return null
}

function Lazy({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
}

/** `<Lazy>` + `<RequirePermission>` around one page — the one pattern every route below uses. */
function Page({ permission, children }: { permission: string | string[]; children: React.ReactNode }) {
  return (
    <Lazy>
      <RequirePermission permission={permission}>{children}</RequirePermission>
    </Lazy>
  )
}

export function AppRouter() {
  const appRoutes = (
    <Route element={<AppLayout key="industry" />}>
      <Route path="/dashboard" element={<Page permission={PERMISSIONS.DASHBOARD_VIEW}><DashboardPage /></Page>} />
      <Route path="/import" element={<Page permission={PERMISSIONS.RAW_MATERIAL_VIEW}><ImportPage /></Page>} />
      <Route path="/production" element={<Page permission={PERMISSIONS.PRODUCTION_VIEW}><ProductionPage /></Page>} />
      <Route path="/sales" element={<Page permission={PERMISSIONS.SALES_VIEW}><SalesPage /></Page>} />
      <Route path="/customers" element={<Page permission={PERMISSIONS.CUSTOMERS_VIEW}><CustomersPage /></Page>} />
      {/* Before /customers/:id so the static segment wins the match — and
          gated on the Admin-only private-ledger permission, not on
          CUSTOMERS_VIEW, which every Manager holds. */}
      <Route
        path="/customers/internal-ledger"
        element={
          <Page permission={PERMISSIONS.CUSTOMER_INTERNAL_LEDGER_VIEW}>
            <CustomerInternalLedgerPage />
          </Page>
        }
      />
      <Route path="/customers/:id" element={<Page permission={PERMISSIONS.CUSTOMERS_VIEW}><CustomerDetailPage /></Page>} />
      <Route path="/customer-ledger" element={<Page permission={PERMISSIONS.CUSTOMER_LEDGER_VIEW}><CustomerLedgerPage /></Page>} />
      <Route path="/payments" element={<Page permission={PERMISSIONS.CASH_IN_VIEW}><PaymentsPage /></Page>} />
      <Route path="/receipts" element={<Page permission={PERMISSIONS.RECEIPTS_VIEW}><MoneyReceiptsPage /></Page>} />
      <Route path="/products" element={<Page permission={PERMISSIONS.RAW_MATERIAL_VIEW}><ProductsPage /></Page>} />
      <Route path="/pnl" element={<Page permission={PERMISSIONS.PROFIT_VIEW}><ProfitPage /></Page>} />
      <Route path="/ledger" element={<Page permission={PERMISSIONS.LEDGER_VIEW}><LedgerPage /></Page>} />
      <Route path="/closing" element={<Page permission={PERMISSIONS.CLOSING_VIEW}><ClosingPage /></Page>} />
      <Route path="/reports" element={<Page permission={PERMISSIONS.REPORTS_VIEW}><ReportsPage /></Page>} />
      {/* Declared before /settings so the more specific path wins. */}
      <Route
        path="/settings/audit-history"
        element={
          <Page permission={PERMISSIONS.AUDIT_VIEW}>
            <AuditHistoryPage />
          </Page>
        }
      />
      <Route
        path="/settings"
        element={
          <Page permission={[PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.USERS_VIEW, PERMISSIONS.ROLES_VIEW]}>
            <SettingsPage />
          </Page>
        }
      />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Route>
  )

  if (__OFFLINE__) {
    return (
      <>
        <SeoForRoute />
        <Routes>{appRoutes}</Routes>
      </>
    )
  }

  return (
    <>
      <SeoForRoute />
      <Routes>
        <Route path="/" element={<Lazy><LandingPage /></Lazy>} />
        <Route path="/login" element={<Lazy><LoginPage /></Lazy>} />
        {/* Bhuiyan Traders' sign-in: same accounts and passwords, lands on Traders' dashboard. */}
        <Route path="/bhuiyantraders" element={<Lazy><LoginPage afterLogin="/bhuiyantraders/dashboard" traders /></Lazy>} />
        <Route element={<RequireAuth />}>
          {appRoutes}
          {/* Bhuiyan Traders — the same app frame, but with Traders' own
              sidebar and name (shell="traders"); nothing of it appears in
              Bhuiyan Industry's frame. `key` remounts the layout when moving
              between the two, so their sidebar state never mixes. Backend
              build only: Traders' books live on the server. */}
          <Route
            element={
              <TradersDataProvider>
                <AppLayout key="traders" shell="traders" />
              </TradersDataProvider>
            }
          >
            <Route path="/bhuiyantraders/dashboard" element={<Page permission={PERMISSIONS.TRADERS_DASHBOARD_VIEW}><TradersDashboardPage /></Page>} />
            <Route path="/bhuiyantraders/import" element={<Page permission={PERMISSIONS.TRADERS_IMPORT_VIEW}><TradersImportPage /></Page>} />
            <Route path="/bhuiyantraders/export" element={<Page permission={PERMISSIONS.TRADERS_EXPORT_VIEW}><TradersExportPage /></Page>} />
            <Route path="/bhuiyantraders/customers" element={<Page permission={PERMISSIONS.TRADERS_EXPORT_VIEW}><TradersCustomersPage /></Page>} />
            <Route path="/bhuiyantraders/products" element={<Page permission={PERMISSIONS.TRADERS_DASHBOARD_VIEW}><TradersProductsPage /></Page>} />
            <Route path="/bhuiyantraders/ledger" element={<Page permission={PERMISSIONS.TRADERS_LEDGER_VIEW}><TradersLedgerPage /></Page>} />
            <Route path="/bhuiyantraders/receipts" element={<Page permission={PERMISSIONS.TRADERS_RECEIPTS_VIEW}><TradersMoneyReceiptsPage /></Page>} />
            <Route path="/bhuiyantraders/reports" element={<Page permission={PERMISSIONS.TRADERS_REPORTS_VIEW}><TradersReportsPage /></Page>} />
            {/* Declared before /bhuiyantraders/settings so the more specific path wins. */}
            <Route path="/bhuiyantraders/settings/audit-history" element={<Page permission={PERMISSIONS.TRADERS_AUDIT_VIEW}><AuditHistoryPage service={tradersAuditService} /></Page>} />
            <Route path="/bhuiyantraders/settings" element={<Page permission={PERMISSIONS.TRADERS_SETTINGS_VIEW}><TradersSettingsPage /></Page>} />
          </Route>
        </Route>
      </Routes>
    </>
  )
}
