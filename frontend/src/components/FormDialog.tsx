import { useState, type ReactNode } from 'react'
import { Dialog } from '@ui5/webcomponents-react/Dialog'
import { Bar } from '@ui5/webcomponents-react/Bar'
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
  children: ReactNode
}) {
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const requestClose = () => {
    if (busy) return
    if (dirty) setConfirmDiscard(true)
    else onClose()
  }

  const width = size === 'md' ? 'max-w-xl' : size === 'xl' ? 'max-w-5xl' : 'max-w-3xl'

  return (
    <>
      <Dialog
        open={open}
        headerText={title}
        onBeforeClose={(e) => {
          // Escape goes through the same guard as Cancel; a programmatic close (open → false) is let through.
          if (!e.detail.escPressed) return
          e.preventDefault()
          requestClose()
        }}
        className={cn('w-[calc(100vw-2rem)]', width)}
        footer={
          <Bar
            design="Footer"
            endContent={
              <>
                <Button variant="ghost" onClick={requestClose} disabled={busy}>
                  Cancel
                </Button>
                <Button variant={submitVariant} loading={busy} disabled={submitDisabled} onClick={onSubmit}>
                  {submitIcon}
                  {submitLabel}
                </Button>
              </>
            }
          />
        }
      >
        <div className={cn(styles.body, 'p-1')}>
          {description && <p className={styles.intro}>{description}</p>}
          {children}
        </div>
      </Dialog>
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
