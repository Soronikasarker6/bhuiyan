import companySeal from '../../assets/company-seal.webp'

/**
 * The company seal stamped faintly behind every printed document.
 *
 * Rendered by `PrintSheet` once per printed page (see `paginate.ts`), centred
 * in that page, so a ten-page ledger carries the seal on all ten in every
 * browser — Safari included, which prints a `position: fixed` element once.
 *
 * Kept deliberately faint (see `.print-watermark img` in print.css) and behind
 * the content (`PrintSheet` lifts its content above it) — a seal marks the
 * paper as the company's, it must never compete with the figures printed over it.
 */
/** `src` replaces the seal — Bhuiyan Traders prints its own logo. */
export function PrintWatermark({ src = companySeal }: { src?: string } = {}) {
  return (
    <div className="print-watermark" aria-hidden>
      <img src={src} alt="" draggable={false} />
    </div>
  )
}
