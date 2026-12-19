import { useEffect, useState } from 'react'
import { Dialog } from '@ui5/webcomponents-react/Dialog'
import { Bar } from '@ui5/webcomponents-react/Bar'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import type { StockShortage } from '@/types'

const qty = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 })
const unitLabel = (u: StockShortage['unit']) => (u === 'ton' ? 'TON' : 'Feet')

/**
 * Shown when the server refuses an export for lack of finished goods stock.
 * It lists what is short. A user holding TRADERS_STOCK_OVERRIDE (as the
 * server reports it) can save anyway with a reason, which the server keeps on
 * the invoice and in the audit history. Anyone else can only go back and
 * change the quantities. The server enforces all of this; the dialog only
 * reflects it.
 */
export function StockShortageDialog({
  open,
  shortages,
  canOverride,
  onOverride,
  onClose,
}: {
  open: boolean
  shortages: StockShortage[]
  canOverride: boolean
  /** Resubmits with the override and reason; resolves once the save has finished. */
  onOverride: (reason: string) => Promise<void>
  onClose: () => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) setReason('')
  }, [open])

  const override = async () => {
    setBusy(true)
    try {
      await onOverride(reason.trim())
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      headerText="Not enough stock"
      state="Negative"
      onClose={() => !busy && onClose()}
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              <Button variant="ghost" onClick={onClose} disabled={busy}>
                Back to the invoice
              </Button>
              {canOverride && (
                <Button variant="destructive" loading={busy} disabled={reason.trim() === ''} onClick={override}>
                  Override and save
                </Button>
              )}
            </>
          }
        />
      }
    >
      <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
        This export takes more finished goods than are in stock. Nothing has been saved.
      </p>
      <table className="mt-3 w-full text-[0.8125rem]" aria-label="Stock shortages">
        <thead>
          <tr className="border-b border-border text-2xs uppercase tracking-wider text-muted-foreground">
            <th className="py-1.5 text-left font-medium">Product</th>
            <th className="py-1.5 text-right font-medium">Available</th>
            <th className="py-1.5 text-right font-medium">Requested</th>
            <th className="py-1.5 text-right font-medium">Short by</th>
          </tr>
        </thead>
        <tbody>
          {shortages.map((s) => (
            <tr key={`${s.productId}-${s.unit}`} className="border-b border-border/60">
              <td className="py-1.5 font-medium">{s.product}</td>
              <td className="py-1.5 text-right font-mono">{qty(s.available)} {unitLabel(s.unit)}</td>
              <td className="py-1.5 text-right font-mono">{qty(s.requested)} {unitLabel(s.unit)}</td>
              <td className="py-1.5 text-right font-mono font-semibold text-destructive">{qty(s.deficit)} {unitLabel(s.unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {canOverride ? (
        <div className="mt-4">
          <Field required label="Reason for overriding" htmlFor="stock-override-reason" hint="Saved with the invoice and in the audit history. Stock will go below zero.">
            <Textarea id="stock-override-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
      ) : (
        <p className="mt-4 text-[0.8125rem] text-muted-foreground">
          Reduce the quantities, or ask a user with the stock override permission to save it.
        </p>
      )}
    </Dialog>
  )
}
