import { useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Plus, Scale } from 'lucide-react'
import { MessageStrip } from '@ui5/webcomponents-react/MessageStrip'
import type { Product } from '@/types'
import { Dialog } from '@ui5/webcomponents-react/Dialog'
import { Bar } from '@ui5/webcomponents-react/Bar'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DatePicker } from '@/components/ui/date-picker'
import { ReusableValueField } from '@/features/imports/ReusableValueField'
import { PricePerTonField } from '@/features/imports/PricePerTonField'
import { netWeightKg, kgToTons } from '@/utils/imports'
import { formatCurrency, formatNumber, formatTons, todayISO } from '@/utils/format'

/**
 * Record a raw material import: gross weight in, tare weight in, net weight
 * worked out.
 *
 *     Net Weight = Gross Weight − Tare Weight
 *
 * computed live as the two figures are typed, so nobody reaches for a
 * calculator and nobody can type a net weight that disagrees with the two
 * weighbridge figures behind it — the field does not exist to type into.
 *
 * Price per Ton (§1) is optional — a receipt can be logged before the bill
 * is settled — but when it is given, it is what `averageCostPerTon` and
 * every downstream Net Profit figure ultimately rest on. A small unit
 * toggle lets it be typed either per kg or per ton; one canonical per-ton
 * number is what gets saved either way.
 */

const schema = z
  .object({
    date: z.string().min(1, 'Pick the date.'),
    productId: z.string().min(1, 'Choose a product.'),
    shipName: z.string().max(120).optional(),
    serialNo: z.string().max(60).optional(),
    truckNo: z.string().max(40).optional(),
    grossWeightKg: z.coerce
      .number({ invalid_type_error: 'Enter the gross weight.' })
      .positive('Gross weight must be more than zero.'),
    tareWeightKg: z.coerce
      .number({ invalid_type_error: 'Enter the tare weight.' })
      .min(0, 'Tare weight cannot be negative.'),
    pricePerTon: z.coerce.number().nonnegative().optional(),
    notes: z.string().max(300).optional(),
  })
  .refine((values) => values.tareWeightKg < values.grossWeightKg, {
    message: 'Tare weight must be less than gross weight — net weight cannot be zero or negative.',
    path: ['tareWeightKg'],
  })

export type ImportFormValues = z.input<typeof schema>
export type ImportSubmit = z.output<typeof schema>

export function ImportEntryForm({
  products,
  pricesForProduct,
  shipNames,
  truckNos,
  open,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  products: Product[]
  /** Every distinct price/ton previously used for this product, newest first. */
  pricesForProduct: (productId: string) => number[]
  /** Every distinct Ship Name / Truck No. previously used, newest first (§14–§16) — never product-scoped. */
  shipNames: string[]
  truckNos: string[]
  /** Resolve `false` when the save failed — the dialog then stays open with what was typed. */
  onSubmit: (values: ImportSubmit) => boolean | void | Promise<boolean | void>
}) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<ImportFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      date: todayISO(),
      productId: products[0]?.id ?? '',
      shipName: '',
      serialNo: '',
      truckNo: '',
      grossWeightKg: '' as unknown as number,
      tareWeightKg: '' as unknown as number,
      pricePerTon: undefined,
      notes: '',
    },
  })

  useEffect(() => {
    if (!products.some((p) => p.id === watch('productId'))) {
      setValue('productId', products[0]?.id ?? '')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products])

  const productId = watch('productId')
  const gross = Number(watch('grossWeightKg')) || 0
  const tare = Number(watch('tareWeightKg')) || 0
  const net = netWeightKg(gross, tare)
  const oversized = tare > 0 && gross > 0 && tare >= gross

  const previousPrices = useMemo(() => pricesForProduct(productId), [pricesForProduct, productId])

  // Bumped to put PricePerTonField back to its default shape after a save;
  // a product change reseeds it through `productId` in the same key.
  const [priceSeed, setPriceSeed] = useState(0)

  // Selecting a product clears the price — one that made sense for White
  // limestone should never silently carry over to Grey.
  useEffect(() => {
    setValue('pricePerTon', undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId])

  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const submit = handleSubmit(async (values) => {
    const ok = await onSubmit(values as ImportSubmit)
    if (ok === false) return
    onOpenChange(false)
    reset({
      date: values.date,
      productId: values.productId,
      shipName: values.shipName,
      serialNo: '',
      truckNo: '',
      grossWeightKg: '' as unknown as number,
      tareWeightKg: '' as unknown as number,
      pricePerTon: undefined,
      notes: '',
    })
    setPriceSeed((n) => n + 1)
  })

  // Closing never happens mid-save, and a half-typed receipt is never thrown away silently.
  const requestClose = () => {
    if (isSubmitting) return
    if (isDirty) setConfirmDiscard(true)
    else onOpenChange(false)
  }
  const discard = () => {
    reset()
    setPriceSeed((n) => n + 1)
    setConfirmDiscard(false)
    onOpenChange(false)
  }

  return (
    <>
    <Dialog
      open={open}
      headerText="New import entry"
      onBeforeClose={(e) => {
        // Escape goes through the same guard as Cancel; a programmatic close (open → false) is let through.
        if (!e.detail.escPressed) return
        e.preventDefault()
        requestClose()
      }}
      className="w-[calc(100vw-2rem)] max-w-2xl"
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              <Button variant="ghost" onClick={requestClose} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button loading={isSubmitting} disabled={products.length === 0} onClick={submit}>
                <Plus />
                Record import
              </Button>
            </>
          }
        />
      }
    >
      <form onSubmit={submit} noValidate className="p-1">
        <p className="mb-4 text-xs text-muted-foreground">Weighbridge in, weighbridge out — net weight is worked out for you.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field required label="Date" error={errors.date?.message} htmlFor="imp-date">
            <DatePicker id="imp-date" max={todayISO()} value={watch('date')} onChange={(v) => setValue('date', v)} />
          </Field>

          <Field required label="Limestone / Product" error={errors.productId?.message} htmlFor="imp-product">
            <Select value={productId} onValueChange={(value) => setValue('productId', value)}>
              <SelectTrigger id="imp-product" className="field-highlight">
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

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <ReusableValueField
            id="imp-ship"
            label="Ship name (optional)"
            value={watch('shipName') ?? ''}
            options={shipNames}
            placeholder="Select or add a ship"
            onChange={(v) => setValue('shipName', v)}
          />
          <Field label="Serial / SL No. (optional)" htmlFor="imp-serial">
            <Input id="imp-serial" placeholder="SL-014" {...register('serialNo')} />
          </Field>
          <ReusableValueField
            id="imp-truck"
            label="Truck No. (optional)"
            value={watch('truckNo') ?? ''}
            options={truckNos}
            placeholder="Select or add a truck"
            onChange={(v) => setValue('truckNo', v)}
          />
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field required label="Gross weight (kg)" error={errors.grossWeightKg?.message} htmlFor="imp-gross">
            <Input
              id="imp-gross"
              type="number"
              min={0}
              step="0.001"
              inputMode="decimal"
              placeholder="28480"              {...register('grossWeightKg')}
            />
          </Field>

          <Field required label="Tare weight (kg)" error={errors.tareWeightKg?.message} htmlFor="imp-tare">
            <Input
              id="imp-tare"
              type="number"
              min={0}
              step="0.001"
              inputMode="decimal"
              placeholder="7820"              {...register('tareWeightKg')}
            />
          </Field>
        </div>

        <div
          className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-success-200 bg-success-100/60 px-4 py-3"
          aria-live="polite"
        >
          <span className="flex items-center gap-2 text-[0.8125rem] font-medium text-success-800">
            <Scale className="h-4 w-4" aria-hidden />
            Net weight
          </span>
          <span className="text-right">
            <span className="block font-mono tabular text-lg font-bold text-success-800">
              {formatNumber(net)} kg
            </span>
            <span className="block font-mono tabular text-2xs text-success-700">{formatTons(kgToTons(net))} Ton</span>
          </span>
        </div>

        {oversized && !errors.tareWeightKg && (
          <MessageStrip design="Negative" hideCloseButton className="mt-2">
            Tare weight looks too high for this gross weight — double check the weighbridge slip.
          </MessageStrip>
        )}

        <div className="mt-4">
          <PricePerTonField
            idPrefix="imp"
            // Reseeded on a product change and after each save, so a custom
            // price typed for one receipt is not left half-open on the next.
            seedKey={`${productId}:${priceSeed}`}
            value={Number(watch('pricePerTon')) || undefined}
            previousPrices={previousPrices}
            onChange={(next) => setValue('pricePerTon', next)}
          />
        </div>

        {watch('pricePerTon') ? (
          <p className="mt-2 text-2xs text-muted-foreground">
            Value of this receipt: {formatCurrency(kgToTons(net) * (Number(watch('pricePerTon')) || 0))} ({formatCurrency(Number(watch('pricePerTon')) || 0)} / Ton)
          </p>
        ) : null}

        <div className="mt-4">
          <Field label="Notes (optional)" htmlFor="imp-notes">
            <Textarea id="imp-notes" rows={2} placeholder="Anything worth noting about this receipt" {...register('notes')} />
          </Field>
        </div>

        {/* Enter in a field still submits; the visible button lives in the footer. */}
        <button type="submit" hidden />

        {products.length === 0 && (
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Add a product in Products &amp; Mesh Sizes before recording an import.
          </p>
        )}
      </form>
    </Dialog>
    <ConfirmDialog
      open={confirmDiscard}
      onOpenChange={setConfirmDiscard}
      title="Discard this import entry?"
      description="What you have typed so far will be lost. Nothing has been recorded yet."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      onConfirm={discard}
    />
    </>
  )
}
