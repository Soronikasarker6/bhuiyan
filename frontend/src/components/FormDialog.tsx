import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { cn } from '@/utils/cn'
import styles from './FormDialog.module.css'

/**
 * The "New …" entry modal used by the register pages: a UI5 Dialog with the
 * form in a scrollable body and Cancel / submit pinned in the footer.
 *
 * - Cancel and Escape are ignored while a save is in flight.
 * - Closing a form with unsaved input asks before throwing it away.
 * - The form itself owns validation and saving; this only frames it.
 */
export function FormDialog({
  open,
  title,
  description,
  busy,
  dirty,
  submitLabel,
  submitIcon,
  submitVariant = 'default',
  submitDisabled = false,
  onSubmit,
  onClose,
  onDiscard,
  discardTitle = 'Discard this entry?',
  size = 'lg',
  showCancel = false,
  editKey,
  children,
}: {
  open: boolean
  title: string
  description?: ReactNode
  busy: boolean
  dirty: boolean
  submitLabel: ReactNode
  submitIcon?: ReactNode
  submitVariant?: 'default' | 'success' | 'destructive'
  submitDisabled?: boolean
  onSubmit: () => void
  /** Close without saving (already confirmed when the form was dirty). */
  onClose: () => void
  /** Called before `onClose` when the user confirms discarding — reset the form here. */
  onDiscard?: () => void
  discardTitle?: string
  size?: 'md' | 'lg' | 'xl'
  /** Always show Cancel (e.g. while editing an existing record). */
  showCancel?: boolean
  /** Changes when a record is loaded for editing; the card scrolls into view. */
  editKey?: string | null
  children: ReactNode
}) {
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const requestClose = () => {
    if (busy) return
    if (dirty) setConfirmDiscard(true)
    else onClose()
  }

  const width = size === 'md' ? 'max-w-xl' : size === 'xl' ? 'max-w-5xl' : 'max-w-3xl'

  // Shown inline at the top of the page (not as a modal). `open` is ignored: the form is always on the page.
  void open
  void width
  // Editing loads into this card, so bring it into view when the title changes.
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (editKey) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editKey])

  return (
    <>
      <section ref={ref} className="mb-4 scroll-mt-4 min-w-0 rounded-xl border border-border bg-card shadow-card">
        <header className="border-b border-border px-4 py-3">
          <h2 className="text-[0.9375rem] font-semibold leading-tight tracking-tight">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </header>
        <div className={cn(styles.body, 'p-3 sm:p-4')}>{children}</div>
        <footer className="flex flex-col-reverse gap-2 border-t border-border px-3 py-3 sm:flex-row sm:justify-end sm:px-4 [&>*]:w-full sm:[&>*]:w-auto">
          {(dirty || showCancel) && (
            <Button variant="ghost" onClick={requestClose} disabled={busy}>
              Cancel
            </Button>
          )}
          <Button variant={submitVariant} loading={busy} disabled={submitDisabled} onClick={onSubmit}>
            {submitIcon}
            {submitLabel}
          </Button>
        </footer>
      </section>
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={discardTitle}
        description="What you have typed so far will be lost. Nothing has been saved yet."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => {
          setConfirmDiscard(false)
          onDiscard?.()
          onClose()
        }}
      />
    </>
  )
}

/** One titled block of fields inside a `FormDialog`, separated from the next by a rule. */
export function FormSection({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <div className="flex items-center justify-between gap-2">
        <h3 className={styles.sectionTitle}>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  )
}
