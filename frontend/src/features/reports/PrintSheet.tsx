import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { formatDateTime, todayISO, formatDateLong } from '@/utils/format'
import { useCompanyProfile } from '@/hooks/useCompanyProfile'
import type { CompanyProfile } from '@/types'
import { PrintWatermark } from './PrintWatermark'
import tradersLogo from '@/assets/traders-logo.webp'
import companySeal from '../../assets/company-seal.webp'
import { paginate, type PageSpec } from './paginate'

/**
 * Printing.
 *
 * Reports print from a dedicated document rather than by hiding parts of the
 * application with CSS. That distinction matters: a printed register is a
 * business document that gets filed, signed and handed to an auditor, and it
 * should look like one — ruled table, company header, date range, a footer
 * saying when it was produced — not like a screenshot of a web page with the
 * navigation removed.
 *
 * The payload is deliberately plain data. Any screen can hand a table to the
 * printer without the print layout knowing anything about that screen.
 */

export interface PrintColumn {
  key: string
  label: string
  align?: 'left' | 'right'
}

export interface PrintPayload {
  title: string
  subtitle?: string
  meta?: Array<{ label: string; value: string }>
  columns: PrintColumn[]
  rows: Array<Record<string, string>>
  /** A closing total row, rendered in bold beneath the body. */
  totals?: Record<string, string>
  footnote?: string
  /**
   * The party a statement is about — printed as a prominent heading between
   * the letterhead and the table, so whose ledger this is reads first.
   */
  party?: { name: string; details?: string[] }
  /**
   * The closing Due/Advance, printed beneath the table with the amount in
   * words. `amount` is already formatted; `words` from `amountToWords`.
   */
  balance?: { label: string; amount: string; words: string }
  /**
   * Prints under another business's name — Bhuiyan Traders' ledger. Replaces
   * the Company Profile letterhead (which is Bhuiyan Industry's), and leaves
   * out Industry's seal, watermark and contact details. Absent = unchanged.
   */
  brand?: { name: string; tagline?: string } & Partial<Omit<CompanyProfile, 'name' | 'tagline'>>
}

/**
 * A blank, pre-printed form rather than a document filled from records — the
 * Money Receipt pad written by hand. Only the letterhead is filled in.
 */
export interface BlankReceiptTemplate {
  template: 'blank-money-receipt'
  /** Printed-document brand (Bhuiyan Traders); omit for Bhuiyan Industry's own profile. */
  brand?: PrintPayload['brand']
  /** Optional closing line from settings, e.g. a thank-you or terms. */
  footnote?: string
}

interface PrintValue {
  print: (payload: PrintPayload | BlankReceiptTemplate) => void
}

const PrintContext = createContext<PrintValue | null>(null)

export function PrintProvider({ children }: { children: ReactNode }) {
  const [payload, setPayload] = useState<PrintPayload | BlankReceiptTemplate | null>(null)

  const print = useCallback((next: PrintPayload | BlankReceiptTemplate) => {
    // The dialog opens from PrintSheet's `onReady`, once its pages are laid
    // out and every image (seal, logo) has loaded — a fixed delay was too
    // short on phones, which printed the seal missing or half-drawn.
    setPayload(next)
  }, [])

  // Clear after printing so the sheet is not left in the DOM, where it would
  // be read out by a screen reader and would print again next time.
  useEffect(() => {
    const clear = () => setPayload(null)
    window.addEventListener('afterprint', clear)
    return () => window.removeEventListener('afterprint', clear)
  }, [])

  return (
    <PrintContext.Provider value={{ print }}>
      {children}
      {payload &&
        ('template' in payload ? (
          <BlankReceiptSheet template={payload} onReady={() => window.print()} />
        ) : (
          <PrintSheet payload={payload} onReady={() => window.print()} />
        ))}
    </PrintContext.Provider>
  )
}

export function usePrint(): PrintValue {
  const value = useContext(PrintContext)
  if (!value) throw new Error('usePrint must be used inside a PrintProvider')
  return value
}

/**
 * The same `PrintPayload` as a CSV — every register in the app builds one
 * payload and hands it to both `print()` (PDF, via the browser's print
 * dialog) and this function (CSV), so the two never drift apart. Quoting
 * everything is the safe choice: names and details contain commas, and a
 * register that breaks a spreadsheet is not a register.
 */
export function printPayloadToCsv(payload: PrintPayload): string {
  const escape = (value: string) => `"${String(value ?? '').replace(/"/g, '""')}"`
  const lines: string[] = []

  if (payload.meta && payload.meta.length > 0) {
    for (const entry of payload.meta) lines.push(`${escape(entry.label)},${escape(entry.value)}`)
    lines.push('')
  }

  lines.push(payload.columns.map((column) => escape(column.label)).join(','))
  for (const row of payload.rows) {
    lines.push(payload.columns.map((column) => escape(row[column.key] ?? '')).join(','))
  }

  if (payload.totals) {
    lines.push(payload.columns.map((column) => escape(payload.totals?.[column.key] ?? '')).join(','))
  }

  if (payload.footnote) {
    lines.push('')
    lines.push(escape(payload.footnote))
  }

  return '﻿' + lines.join('\r\n')
}

/** The printed content width the pages are laid out for: A4 less the 14mm `@page` margins. */
const PRINT_WIDTH_PX = 182 * (96 / 25.4)

/**
 * iPhone / iPad Safari lays a printed page out at the screen's width (about
 * 400–500 CSS px) instead of the paper's, so a page block sized for A4 is
 * too wide (columns cut off on the right) and too tall (it spills onto a
 * second sheet, pushing the seal there half-clipped). Zooming the whole sheet
 * by screen width ÷ A4 width shrinks each page block to fit one sheet, laid
 * out exactly as on desktop. Every other browser lays print out at the
 * paper's width and gets 1.
 */
function iosPrintZoom(): number {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return 1
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    // iPadOS reports itself as a Mac, but a Mac has no touch screen.
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (!ios) return 1
  const width = document.documentElement.clientWidth || window.innerWidth
  // A little under the screen width, so rounding never puts a block past its sheet.
  return Math.min(1, (width * 0.94) / PRINT_WIDTH_PX)
}

/**
 * Resolves when every image inside `root` has loaded and decoded, or after
 * `timeoutMs` at the latest, so a missing image can never block printing.
 */
function waitForImages(root: HTMLElement, timeoutMs: number): Promise<void> {
  const images = [...root.querySelectorAll('img')]
  const ready = Promise.all(
    images.map((img) => {
      // Inside a hidden sheet some browsers defer loading; ask for it now.
      img.loading = 'eager'
      const loaded = img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            img.addEventListener('load', () => resolve(), { once: true })
            img.addEventListener('error', () => resolve(), { once: true })
          })
      return loaded.then(() => (img.decode ? img.decode().catch(() => undefined) : undefined))
    }),
  ).then(() => undefined)
  return Promise.race([ready, new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs))])
}

/** One millimetre in CSS pixels. */
const MM = 96 / 25.4

/**
 * Height of one printed page block. It must sit below the printable height
 * of A4 in every browser this is printed from — Chrome gives 269mm (A4 less
 * the 14mm `@page` margins), Safari about 250mm (it keeps room for its own
 * header and footer). Rows are packed a little short of it, so rounding can
 * never push a block past the end of its sheet.
 */
const PAGE_HEIGHT_MM = 245
const PAGE_FILL_PX = (PAGE_HEIGHT_MM - 4) * MM

/**
 * Text sizes tried, largest first, until the table fits the page width.
 * 0.62 of 10.5pt is about 6.5pt, still legible on paper. Below that, cells
 * wrap instead (`overflow-wrap: break-word` in print.css), so a column is
 * never cut off at the right edge.
 */
const FIT_SCALES = [1, 0.93, 0.86, 0.8, 0.74, 0.68, 0.62]

interface SheetLayout {
  payload: PrintPayload
  profile: CompanyProfile
  /**
   * Column widths as percentages of the table, from the measured table, so
   * every page's table matches. Percentages rather than pixels: the browser's
   * printable width differs (Chrome vs Safari margins), and a pixel width
   * frozen at one of them overflows, and is clipped on, a narrower page.
   */
  colWidths: number[]
  /** Text scale that made the table fit the page width (1 = normal). */
  scale: number
  pages: PageSpec[]
}

/**
 * The printed document.
 *
 * Hidden on screen, visible on paper. Black on white with real rules — the
 * screen's cream and maroon cost ink and reproduce badly on an office laser.
 *
 * Rendered twice: first all in one piece, off-screen at the printed page's
 * width, to measure it; then as explicit pages (see `paginate`), each with
 * its own company seal and column header. Both renders happen before the
 * browser paints, well inside the delay before `window.print()`.
 */
function PrintSheet({ payload, onReady }: { payload: PrintPayload; onReady: () => void }) {
  const { profile } = useCompanyProfile()
  const [layout, setLayout] = useState<SheetLayout | null>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const printedFor = useRef<PrintPayload | null>(null)
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const current = layout && layout.payload === payload && layout.profile === profile ? layout : null

  // Once the pages exist, wait for their images, then open the print dialog —
  // once per document. A phone may take well over a frame to fetch and decode
  // the seal; printing before that leaves it out of the PDF.
  useEffect(() => {
    if (!current || !sheetRef.current || printedFor.current === payload) return
    let cancelled = false
    waitForImages(sheetRef.current, 4000).then(() => {
      // Two frames so the decoded images are painted into the pages first.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (cancelled || printedFor.current === payload) return
          printedFor.current = payload
          onReadyRef.current()
        }),
      )
    })
    return () => {
      cancelled = true
    }
  }, [current, payload])

  useLayoutEffect(() => {
    if (current || !measureRef.current) return
    const root = measureRef.current
    const table = root.querySelector<HTMLTableElement>('.print-table')!
    const top = root.querySelector<HTMLElement>('[data-part="top"]')!
    const tail = root.querySelector<HTMLElement>('[data-part="tail"]')!

    // Fit the width first: shrink the text step by step until the table's
    // columns no longer need more room than the page has. An auto-layout
    // table at `width: 100%` only grows past its container when its content
    // cannot fit, so its width is the test.
    // Start from the natural, auto-sized table every time: a previous pass
    // (React runs this effect twice in development) leaves it fixed-layout
    // with frozen widths, and a fixed table never grows, so it would always
    // appear to fit.
    table.style.tableLayout = ''
    table.querySelectorAll('col').forEach((col) => {
      col.style.width = ''
    })

    const available = root.getBoundingClientRect().width
    let scale = FIT_SCALES[0]
    for (const candidate of FIT_SCALES) {
      scale = candidate
      root.style.setProperty('--print-scale', String(candidate))
      if (table.getBoundingClientRect().width <= available + 0.5) break
    }

    // Then freeze the auto-sized column widths, as shares of the table: every
    // page renders its table with these proportions, so rows wrap — and
    // measure — the same, at whatever width the browser prints.
    const cellWidths = [...table.tHead!.rows[0].cells].map((cell) => cell.getBoundingClientRect().width)
    const totalWidth = cellWidths.reduce((sum, width) => sum + width, 0) || 1
    const colWidths = cellWidths.map((width) => (width / totalWidth) * 100)
    table.querySelectorAll('col').forEach((col, index) => {
      col.style.width = `${colWidths[index]}%`
    })
    table.style.tableLayout = 'fixed'

    // Row heights from consecutive row tops, so collapsed borders add up exactly.
    const body = table.tBodies[0].getBoundingClientRect()
    const rowTops = [...table.tBodies[0].rows].map((row) => row.getBoundingClientRect().top)
    const rows = rowTops.map((rowTop, index) => (rowTops[index + 1] ?? body.bottom) - rowTop)
    const tableBox = table.getBoundingClientRect()

    const pages = paginate(
      {
        top: top.getBoundingClientRect().height,
        head: body.top - tableBox.top,
        rows,
        totals: tableBox.bottom - body.bottom,
        tail: tail.getBoundingClientRect().height,
      },
      PAGE_FILL_PX,
    )
    setLayout({ payload, profile, colWidths, scale, pages })
  }, [current, payload, profile])

  if (!current) {
    return (
      <div ref={measureRef} className="print-sheet print-measure" aria-hidden>
        <div data-part="top" className="print-part">
          <SheetTop payload={payload} profile={profile} />
        </div>
        <SheetTable payload={payload} rowStart={0} rowEnd={payload.rows.length} totals />
        <div data-part="tail" className="print-part">
          <SheetTail payload={payload} profile={profile} />
        </div>
      </div>
    )
  }

  return (
    <div
      ref={sheetRef}
      className="print-sheet hidden"
      aria-hidden
      style={{ '--print-scale': current.scale, zoom: iosPrintZoom() } as React.CSSProperties}
    >
      {current.pages.map((page, index) => (
        <section key={index} className="print-page">
          {/* The company seal, centred behind this page's content — Bhuiyan
              Industry's, so not on a document printed under another brand. */}
          {payload.brand ? <PrintWatermark src={tradersLogo} /> : <PrintWatermark />}
          <div className="print-sheet-content">
            {page.top && (
              <div className="print-part">
                <SheetTop payload={payload} profile={profile} />
              </div>
            )}
            {page.table && (
              <SheetTable
                payload={payload}
                rowStart={page.rowStart}
                rowEnd={page.rowEnd}
                totals={page.totals}
                colWidths={current.colWidths}
              />
            )}
            {page.tail && (
              <div className="print-part">
                <SheetTail payload={payload} profile={profile} />
              </div>
            )}
          </div>
        </section>
      ))}
    </div>
  )
}

/** Letterhead, party heading, title and meta — the top of page one. */
const CONTACT_ICONS = {
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c0-3.3 3.1-6 7-6s7 2.7 7 6Z',
  phone: 'M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1Z',
  pin: 'M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Z',
  mail: 'M3 5h18v14H3Zm2 2v.5l7 4.5 7-4.5V7Z',
}

function ContactIcon({ icon }: { icon: keyof typeof CONTACT_ICONS }) {
  return (
    <svg viewBox="0 0 24 24" width="9" height="9" aria-hidden style={{ flexShrink: 0 }}>
      <path d={CONTACT_ICONS[icon]} fill={icon === 'pin' ? '#2e7d32' : '#1f3a5f'} />
    </svg>
  )
}

/** One letterhead contact line with its small icon. */
function ContactRow({ icon, children }: { icon: keyof typeof CONTACT_ICONS; children: ReactNode }) {
  return (
    <p style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '7.8pt', margin: '2px 0 0', color: '#222' }}>
      <ContactIcon icon={icon} />
      <span>{children}</span>
    </p>
  )
}

/**
 * The blank Money Receipt — a pre-printed pad to fill in by hand.
 *
 * One A4 page: the same letterhead, watermark and page box as every other
 * printed document, a MONEY RECEIPT title, then an empty body down to the
 * footer — no fields or lines, the whole page is free to write on. Nothing
 * from any record is put on it, not even today's date, so every copy is
 * identical.
 */
function BlankReceiptSheet({ template, onReady }: { template: BlankReceiptTemplate; onReady: () => void }) {
  const { profile } = useCompanyProfile()
  const sheetRef = useRef<HTMLDivElement>(null)
  const printed = useRef(false)
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady

  // Open the print dialog once, after the logo and watermark have loaded.
  useEffect(() => {
    if (!sheetRef.current || printed.current) return
    let cancelled = false
    waitForImages(sheetRef.current, 4000).then(() => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (cancelled || printed.current) return
          printed.current = true
          onReadyRef.current()
        }),
      )
    })
    return () => {
      cancelled = true
    }
  }, [])

  const name = template.brand?.name ?? profile.name

  return (
    <div ref={sheetRef} className="print-sheet hidden" aria-hidden style={{ zoom: iosPrintZoom() } as React.CSSProperties}>
      <section className="print-page">
        {template.brand ? <PrintWatermark src={tradersLogo} /> : <PrintWatermark />}
        <div className="print-sheet-content blank-receipt">
          <Letterhead brand={template.brand} profile={profile} showDate={false} />

          <h2 className="blank-receipt-title">Money Receipt</h2>

          {/* The body is left empty on purpose: the whole page is free to write on. */}
          <div className="blank-receipt-body" />

          <footer className="blank-receipt-footer">
            {template.footnote && <p className="blank-receipt-footnote">{template.footnote}</p>}
            <p>
              {name}
              {(template.brand ? template.brand.tagline : profile.tagline) ? ` — ${template.brand ? template.brand.tagline : profile.tagline}` : ''}
            </p>
          </footer>
        </div>
      </section>
    </div>
  )
}

/**
 * The letterhead at the top of every printed document: the company's mark,
 * name, tagline and contact line, from its profile (or `brand` for Bhuiyan
 * Traders). `showDate` = false for a blank pre-printed form.
 */
function Letterhead({ brand, profile, showDate = true }: { brand?: PrintPayload['brand']; profile: CompanyProfile; showDate?: boolean }) {
  // Another business's document (Bhuiyan Traders) prints its own name only —
  // never Bhuiyan Industry's seal, owner line or contact details.
  // A branded document (Bhuiyan Traders) uses the same letterhead layout,
  // filled from that business's own profile; its logo replaces Industry's seal.
  const branded = Boolean(brand)
  const p: CompanyProfile = brand
    ? { ownerName: '', designation: '', phone: '', email: '', address: '', website: '', logoUrl: null, ...brand, tagline: brand.tagline ?? '' }
    : profile
  const letterName = p.name
  const letterTagline = p.tagline
  // Traders: its uploaded logo, else the bundled Traders logo (like Industry's seal).
  const mark = branded ? p.logoUrl || tradersLogo : companySeal
  return (
    <>
      {/*
        The letterhead. Deliberately small and plain-text: a document is
        identified by its heading, not by the size of the logo above it, and
        every millimetre spent here is a row of data pushed onto a second
        page. Every field here comes from Settings → Company Profile
        (`useCompanyProfile`) — nothing about the business is typed into this
        component, so changing a phone number there reaches the very next
        document printed, invoice or register alike, with nothing to keep in
        sync by hand.
      */}
      <header
        style={{
          borderBottom: '2px solid #1f3a5f',
          paddingBottom: 8,
          marginBottom: 10,
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {/* The company seal — the same mark printed faintly behind every page. */}
            {mark && (
              <>
                <img
                  src={mark}
                  alt=""
                  style={{ height: 66, width: 66, objectFit: 'contain', borderRadius: '50%', flexShrink: 0 }}
                />
                <div style={{ alignSelf: 'stretch', width: 1.5, background: '#1f3a5f' }} />
              </>
            )}
            <div style={{ color: '#1f3a5f' }}>
              <h1
                style={{
                  fontFamily: 'Georgia, "Times New Roman", serif',
                  fontSize: '19pt',
                  fontWeight: 700,
                  margin: 0,
                  lineHeight: 1.05,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                {letterName}
              </h1>
              {letterTagline && (
                <p style={{ fontSize: '8.5pt', fontWeight: 600, margin: '3px 0 0', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
                  {letterTagline}
                </p>
              )}
              {p.ownerName && (
                <ContactRow icon="person">
                  {p.designation && `${p.designation}: `}
                  <strong style={{ fontWeight: 700, color: '#1f3a5f' }}>{p.ownerName}</strong>
                </ContactRow>
              )}
              {(() => {
                // Phone, address, email and website share one line to keep the header short.
                const items = (
                  [
                    ['phone', p.phone],
                    ['pin', p.address],
                    ['mail', p.email],
                    ['mail', p.website],
                  ] as const
                ).filter(([, v]) => v.trim())
                if (items.length === 0) return null
                return (
                  <p style={{ display: 'flex', flexWrap: 'wrap', columnGap: 10, rowGap: 1, fontSize: '7.8pt', margin: '2px 0 0', color: '#222' }}>
                    {items.map(([icon, value], i) => (
                      <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {(i === 0 || items[i - 1][0] !== icon) && <ContactIcon icon={icon} />}
                        {value.trim()}
                      </span>
                    ))}
                  </p>
                )
              })()}
            </div>
          </div>
          {showDate && (
            <p style={{ fontSize: '8.5pt', margin: 0, textAlign: 'right', whiteSpace: 'nowrap' }}>
              {formatDateLong(todayISO())}
            </p>
          )}
        </div>
      </header>
    </>
  )
}

function SheetTop({ payload, profile }: { payload: PrintPayload; profile: CompanyProfile }) {
  return (
    <>
      <Letterhead brand={payload.brand} profile={profile} />

      {payload.party && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 16,
            marginBottom: 12,
            padding: '9px 14px',
            background: '#f7f9fb',
            border: '1px solid #dde3ea',
            borderLeft: '3.5px solid #3a7fc1',
            borderRadius: 4,
            breakInside: 'avoid',
            WebkitPrintColorAdjust: 'exact',
            printColorAdjust: 'exact',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <p style={{ fontSize: '7.5pt', fontWeight: 700, margin: 0, color: '#3a7fc1', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
              Statement for
            </p>
            <p style={{ fontSize: '17pt', fontWeight: 700, margin: '1px 0 0', lineHeight: 1.15, color: '#111827', overflowWrap: 'anywhere' }}>
              {payload.party.name}
            </p>
            {payload.party.details && payload.party.details.length > 0 && (
              <p style={{ fontSize: '9pt', margin: '3px 0 0', color: '#4b5563', overflowWrap: 'anywhere' }}>
                {payload.party.details.join('  •  ')}
              </p>
            )}
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <h2 style={{ fontSize: '13pt', fontWeight: 700, margin: 0, color: '#111827' }}>{payload.title}</h2>
            {payload.subtitle && (
              <span
                style={{
                  display: 'inline-block',
                  marginTop: 4,
                  padding: '2px 9px',
                  borderRadius: 999,
                  background: '#e3effa',
                  color: '#2563a6',
                  fontSize: '8.5pt',
                  fontWeight: 600,
                }}
              >
                {payload.subtitle}
              </span>
            )}
          </div>
        </div>
      )}

      <div style={{ marginBottom: payload.party && !payload.meta?.length ? 0 : 12 }}>
        {!payload.party && <h2 style={{ fontSize: '12.5pt', fontWeight: 700, margin: 0 }}>{payload.title}</h2>}
        {!payload.party && payload.subtitle && (
          <p style={{ fontSize: '9.5pt', margin: '3px 0 0', color: '#333' }}>{payload.subtitle}</p>
        )}

        {payload.meta && payload.meta.length > 0 && (
          <table style={{ border: 'none', marginTop: payload.party ? 0 : 8, fontSize: '9pt' }}>
            <tbody>
              {payload.meta.map((entry) => (
                <tr key={entry.label}>
                  <td style={{ border: 'none', padding: '1px 16px 1px 0', color: '#444' }}>
                    {entry.label}
                  </td>
                  <td style={{ border: 'none', padding: '1px 0', fontWeight: 600 }}>
                    {entry.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

/**
 * A figure in a right-aligned (numeric) column keeps its parts together on
 * paper — "৳ 19,200" or "4.00 Ton" never splits with the symbol on one line
 * and the number on the next. Print only; the CSV keeps plain spaces. The
 * fit-to-width pass measures this too, and `overflow-wrap` still breaks a
 * figure as a last resort, so nothing can run off the page.
 */
function printCell(value: string | undefined, align: PrintColumn['align']): string {
  const text = value ?? ''
  return align === 'right' ? text.replace(/ /g, '\u00a0') : text
}

/**
 * The ruled table — rows `[rowStart, rowEnd)` of it, under its column header.
 * Every page that prints rows prints the header too, so a page torn out of a
 * ledger still says what its columns are.
 */
function SheetTable({
  payload,
  rowStart,
  rowEnd,
  totals = false,
  colWidths,
}: {
  payload: PrintPayload
  rowStart: number
  rowEnd: number
  totals?: boolean
  colWidths?: number[]
}) {
  return (
    <table className="print-table" style={colWidths ? { tableLayout: 'fixed' } : undefined}>
      <colgroup>
        {payload.columns.map((column, index) => (
          <col key={column.key} style={colWidths ? { width: `${colWidths[index]}%` } : undefined} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {payload.columns.map((column) => (
            <th
              key={column.key}
              style={{
                background: '#eee',
                textAlign: column.align ?? 'left',
                fontSize: 'calc(9pt * var(--print-scale))',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
              }}
            >
              {column.label}
            </th>
          ))}
        </tr>
      </thead>

      <tbody>
        {payload.rows.slice(rowStart, rowEnd).map((row, index) => (
          <tr key={index}>
            {payload.columns.map((column) => (
              <td
                key={column.key}
                style={{
                  textAlign: column.align ?? 'left',
                  fontFamily: column.align === 'right' ? 'monospace' : undefined,
                }}
              >
                {printCell(row[column.key], column.align)}
              </td>
            ))}
          </tr>
        ))}

        {payload.rows.length === 0 && rowStart === 0 && (
          <tr>
            <td colSpan={payload.columns.length} style={{ textAlign: 'center', color: '#666' }}>
              No records for this selection.
            </td>
          </tr>
        )}
      </tbody>

      {totals && payload.totals && (
        <tfoot>
          <tr>
            {payload.columns.map((column, index) => (
              <td
                key={column.key}
                style={{
                  fontWeight: 700,
                  borderTop: '2px solid #111',
                  textAlign: column.align ?? 'left',
                  fontFamily: column.align === 'right' ? 'monospace' : undefined,
                }}
              >
                {printCell(payload.totals?.[column.key] ?? (index === 0 ? 'Total' : ''), column.align)}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  )
}

/** Balance, footnote and footer — once, after the last row. */
function SheetTail({ payload, profile }: { payload: PrintPayload; profile: CompanyProfile }) {
  return (
    <>
      {payload.balance && (
        <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end', breakInside: 'avoid' }}>
          <div style={{ border: '1px solid #111', padding: '5px 10px', maxWidth: '70%', textAlign: 'right' }}>
            <p style={{ fontSize: '10.5pt', margin: 0 }}>
              <span style={{ fontWeight: 700 }}>{payload.balance.label}:</span>{' '}
              <span style={{ fontWeight: 700, fontFamily: 'monospace' }}>{payload.balance.amount}</span>
            </p>
            <p style={{ fontSize: '8.5pt', margin: '2px 0 0', fontStyle: 'italic', color: '#333' }}>
              In Words: {payload.balance.words}
            </p>
          </div>
        </div>
      )}

      {payload.footnote && (
        <p style={{ fontSize: '9.5pt', marginTop: 12, fontWeight: 600 }}>{payload.footnote}</p>
      )}

      <footer
        style={{
          marginTop: 22,
          paddingTop: 8,
          borderTop: '1px solid #999',
          fontSize: '8pt',
          color: '#555',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          {/* When it was produced stays on the left: a filed report is only
              as trustworthy as the moment it was run, and figures move. */}
          <span>Generated on {formatDateTime(new Date().toISOString())}</span>
          <span>
            {payload.brand
              ? `Generated by ${payload.brand.name} ${payload.brand.tagline ?? ''}`.trim()
              : 'Generated by Bhuiyan Industry Internal Management System'}
          </span>
        </div>
        <div style={{ marginTop: 3, textAlign: 'center', color: '#777' }}>
          {payload.brand?.name ?? profile.name}
          {(payload.brand ? payload.brand.tagline : profile.tagline) ? ` — ${payload.brand ? payload.brand.tagline : profile.tagline}` : ''}
        </div>
      </footer>
    </>
  )
}
