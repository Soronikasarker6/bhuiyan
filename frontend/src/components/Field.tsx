import type { ReactNode } from 'react'
import { Label } from '@/components/ui/misc'

/**
 * One labelled form field, everywhere in the system.
 *
 * The error and the hint share one line under the control so a validation
 * message never pushes the field below it down the page as it appears.
 */
export function Field({
  label,
  htmlFor,
  error,
  hint,
  required = false,
  children,
}: {
  label: string
  htmlFor?: string
  error?: string
  hint?: string
  /** Marks the label with a red asterisk. Display only — validation stays with the form. */
  required?: boolean
  children: ReactNode
}) {
  return (
    <div>
      <Label htmlFor={htmlFor} className="mb-1.5 block">
        {label}
        {required && (
          <span className="ml-0.5 text-destructive" aria-hidden>
            *
          </span>
        )}
      </Label>
      {children}
      {error ? (
        <p className="mt-1 text-2xs font-medium text-destructive">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-2xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  )
}
