import { Link, Outlet } from 'react-router-dom'
import { ArrowLeft, LogOut, ShieldCheck } from 'lucide-react'
import { StoneMark } from '@/components/StoneMark'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'
import { PageHeaderProvider, usePageHeaderContent } from '@/hooks/usePageHeader'

/**
 * The standalone Backup console at `/backup`.
 *
 * Deliberately outside the main application shell: no sidebar and no business
 * navigation, and it isn't listed in the app's menu. It is reached by its own
 * URL. Access is still the same signed-in session and the Admin-only
 * BACKUP_MANAGE permission (see AppRouter), and every backup endpoint enforces
 * that server-side regardless of this screen.
 *
 * Only rendered in the backend-connected build (`useAuth` needs AuthProvider).
 */
export function BackupLayout() {
  return (
    <PageHeaderProvider>
      <div className="min-h-screen bg-background">
        <BackupHeader />
        <main className="mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6">
          <Outlet />
        </main>
      </div>
    </PageHeaderProvider>
  )
}

function BackupHeader() {
  const { user, logout } = useAuth()
  const { title, description, actions } = usePageHeaderContent()

  return (
    <header className="sticky top-0 z-20 border-b border-border bg-card/95 backdrop-blur print:hidden">
      <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <StoneMark className="h-9 w-9 shrink-0" />
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              <ShieldCheck className="h-3 w-3" aria-hidden />
              Bhuiyan Industry · Backup console
            </p>
            <h1 className="truncate text-base font-semibold leading-tight">{title ?? 'Backups'}</h1>
            {description && <p className="hidden truncate text-xs text-muted-foreground md:block">{description}</p>}
          </div>
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}

        <div className="flex items-center gap-2 border-l border-border pl-3">
          <div className="hidden text-right sm:block">
            <p className="text-xs font-medium leading-tight">{user?.name}</p>
            <p className="text-2xs text-muted-foreground">{user?.email}</p>
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link to="/dashboard" aria-label="Back to the main application">
              <ArrowLeft />
              <span className="hidden lg:inline">Main app</span>
            </Link>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => logout()} aria-label="Sign out">
            <LogOut />
            <span className="hidden lg:inline">Sign out</span>
          </Button>
        </div>
      </div>
    </header>
  )
}
