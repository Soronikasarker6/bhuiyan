import { useEffect, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { MessageStrip } from '@ui5/webcomponents-react/MessageStrip'
import { Field } from '@/components/Field'
import { StoneMark } from '@/components/StoneMark'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { ApiError } from '@/services/api/httpClient'
import tradersLogo from '@/assets/traders-logo.webp'

/**
 * The only route that exists outside `AppLayout` in the backend-connected
 * build — see `src/router/AppRouter.tsx`. The offline single-file build
 * never renders this at all (there is no backend to sign in to).
 */
/**
 * `afterLogin`: where a successful sign-in goes. Default is Bhuiyan Industry's
 * dashboard; /bhuiyantraders passes Traders' dashboard.
 */
export default function LoginPage({ afterLogin = '/dashboard', traders = false }: { afterLogin?: string; traders?: boolean } = {}) {
  // Bhuiyan Traders' sign-in uses Traders' logo, name and red theme.
  useEffect(() => {
    if (!traders) return
    const root = document.documentElement
    root.setAttribute('data-company', 'traders')
    return () => root.removeAttribute('data-company')
  }, [traders])

  const { login, sessionNotice } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // A sign-in never returns to the page that bounced here: /login lands on
  // Industry's dashboard, /bhuiyantraders on Traders' dashboard.
  const AFTER_LOGIN = afterLogin

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    setSubmitting(true)

    try {
      await login(email, password)
      navigate(AFTER_LOGIN, { replace: true })
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? 'Too many sign-in attempts. Wait a minute and try again.'
          : 'Those credentials were not recognised. Check the email and password and try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-secondary/40 px-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-pop">
        <div className="mb-5 text-center">
          {traders ? (
            <img src={tradersLogo} alt="Bhuiyan Traders logo" className="mx-auto block h-24 w-24 object-contain" />
          ) : (
            <StoneMark className="mx-auto block h-16 w-16" />
          )}
          <h1 className="mt-3 font-display text-lg font-semibold">{traders ? 'BHUIYAN TRADERS' : 'BHUIYAN INDUSTRY'}</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">Sign in to continue</p>
        </div>

        {/* Why the last sign-in ended (expired, deactivated, signed out in
            another tab) — set by AuthProvider, cleared by the next login. */}
        {sessionNotice && (
          <MessageStrip design="Critical" hideCloseButton className="mb-4">
            {sessionNotice}
          </MessageStrip>
        )}

        <form onSubmit={submit} className="space-y-3">
          <Field label="Email" htmlFor="login-email">
            <Input
              id="login-email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />
          </Field>

          <Field label="Password" htmlFor="login-password" error={error ?? undefined}>
            <div className="relative">
              <Input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="pr-8"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                tabIndex={-1}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 grid w-8 place-items-center text-muted-foreground hover:text-foreground"
              >
                {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </Field>

          <Button type="submit" className="w-full" disabled={submitting}>
            {/* <LogIn /> */}
            {submitting ? 'Logging in…' : 'Log in'}
          </Button>
        </form>
      </div>
    </div>
  )
}
