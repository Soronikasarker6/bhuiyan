import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Plus } from 'lucide-react'
import type { Product } from '@/types'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DatePicker } from '@/components/ui/date-picker'
import { formatTons, todayISO } from '@/utils/format'
import { kgToTons } from '@/utils/imports'

/**
 * Wastage (§1) — raw material lost to handling, spillage or breakage before
 * it ever became a bag. It is deducted from raw material stock the same way
 * a bagging entry is, but tracked and reported on separately: `Imported →
 * Available → Wastage → Sold → Remaining`.
 *
 * Two rules from §10, checked the same way `SaleForm` checks bag stock: this
 * can never take a material's *current* shipment cycle negative, and it can
 * never land inside a shipment cycle that has already been closed — both
 * checked live, against the same figures the stock cards show.
 */

function buildSchema(
  availableTon: (productId: string) => number,
  cycleClosed: (productId: string, date: string) => boolean,
  productName: (productId: string) => string,
) {
  return z
    .object({
      date: z.string().min(1, 'Pick the date.'),
      productId: z.string().min(1, 'Choose a product.'),
      quantityKg: z.coerce
        .number({ invalid_type_error: 'Enter the quantity.' })
        .positive('Quantity must be more than zero.'),
      reason: z.string().max(200).optional(),
    })
    .superRefine((values, ctx) => {
      if (!values.productId || !values.date) return

      if (cycleClosed(values.productId, values.date)) {
        ctx.addIssue({
          code: 'custom',
          path: ['date'],
          message: `This falls inside a closed shipment cycle for ${productName(values.productId)}. Reopen that shipment first if this entry must be added.`,
        })
        return
      }

      const available = availableTon(values.productId)
      const requestedTon = kgToTons(Number(values.quantityKg) || 0)
      if (requestedTon > available) {
        ctx.addIssue({
          code: 'custom',
          path: ['quantityKg'],
          message: `This would take ${productName(values.productId)} stock negative. Only ${formatTons(available)} Ton is currently available.`,
        })
      }
    })
}

export type WastageFormValues = z.input<ReturnType<typeof buildSchema>>
export type WastageSubmit = z.output<ReturnType<typeof buildSchema>>

export function WastageForm({
  products,
  availableTon,
  cycleClosed,
  open,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  products: Product[]
  /** The material's Current Raw Stock in tons — imported, less production and wastage. */
  availableTon: (productId: string) => number
  /** Whether a date, for a product, falls inside an already-closed shipment cycle. */
  cycleClosed: (productId: string, date: string) => boolean
  /** Resolve `false` when the save failed — the dialog then stays open with what was typed. */
  onSubmit: (values: WastageSubmit) => boolean | void | Promise<boolean | void>
}) {
  const productName = (productId: string) => products.find((p) => p.id === productId)?.name ?? 'this product'
  const schema = buildSchema(availableTon, cycleClosed, productName)

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<WastageFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      date: todayISO(),
      productId: products[0]?.id ?? '',
      quantityKg: '' as unknown as number,
      reason: '',
    },
  })

  useEffect(() => {
    if (!products.some((p) => p.id === watch('productId'))) {
      setValue('productId', products[0]?.id ?? '')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products])

  const productId = watch('productId')

  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const submit = handleSubmit(async (values) => {
    const ok = await onSubmit(values as WastageSubmit)
    if (ok === false) return
    onOpenChange(false)
    reset({ date: values.date, productId: values.productId, quantityKg: '' as unknown as number, reason: '' })
  })

  const requestClose = () => {
    if (isSubmitting) return
    if (isDirty) setConfirmDiscard(true)
    else onOpenChange(false)
  }
  const discard = () => {
    reset()
    setConfirmDiscard(false)
    onOpenChange(false)
  }

  void open
  return (
    <>
    <section className="mb-4 min-w-0 rounded-xl border border-border bg-card shadow-card">
      <header className="border-b border-border px-4 py-3">
        <h2 className="text-[0.9375rem] font-semibold leading-tight tracking-tight">Record wastage</h2>
      </header>
      <div className="p-3 sm:p-4">
      <form onSubmit={submit} noValidate className="p-1">
        <p className="mb-4 text-xs text-muted-foreground">Raw material lost before it became a bag — deducted from stock, reported separately.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field required label="Date" error={errors.date?.message} htmlFor="wst-date">
            <DatePicker id="wst-date" max={todayISO()} value={watch('date')} onChange={(v) => setValue('date', v)} />
          </Field>

          <Field required label="Limestone / Product" error={errors.productId?.message} htmlFor="wst-product">
            <Select value={productId} onValueChange={(value) => setValue('productId', value)}>
              <SelectTrigger id="wst-product" className="field-highlight">
                <SelectValue placeholder="Choose a product" />
              </SelectTrigger>
              <SelectContent>
                {products.map((product) => (
                  <SelectItem key={product.id} value={product.id}>
                    {product.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <div className="mt-4">
          <Field required label="Quantity wasted (kg)" error={errors.quantityKg?.message} htmlFor="wst-qty">
            <Input id="wst-qty" type="number" min={0} step="0.001" inputMode="decimal" {...register('quantityKg')} />
          </Field>
        </div>

        <div className="mt-4">
          <Field label="Reason (optional)" htmlFor="wst-reason">
            <Textarea id="wst-reason" rows={2} placeholder="Spillage, handling loss, breakage…" {...register('reason')} />
          </Field>
        </div>

        <button type="submit" hidden />
      </form>
      </div>
      <footer className="flex flex-col-reverse gap-2 border-t border-border px-3 py-3 sm:flex-row sm:justify-end sm:px-4 [&>*]:w-full sm:[&>*]:w-auto">
              {isDirty && (<Button variant="ghost" onClick={requestClose} disabled={isSubmitting}>
                Cancel
              </Button>)}
              <Button variant="destructive" loading={isSubmitting} disabled={products.length === 0} onClick={submit}>
                <Plus />
                Record wastage
              </Button>
      </footer>
    </section>
    <ConfirmDialog
      open={confirmDiscard}
      onOpenChange={setConfirmDiscard}
      title="Discard this wastage entry?"
      description="What you have typed so far will be lost. Nothing has been recorded yet."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      onConfirm={discard}
    />
    </>
  )
}
