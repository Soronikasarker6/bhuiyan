import tradersLogo from '@/assets/traders-logo.webp'
import type { PrintPayload } from '@/features/reports/PrintSheet'

/**
 * The blank Money Receipt as a Word document (.docx), the editable twin of
 * the printed template (`BlankReceiptSheet`).
 *
 * Same page: A4 with 14mm margins, the company letterhead and a MONEY RECEIPT
 * title at the top, the faint company seal behind the page, the company
 * line at the foot, and an empty body. The letterhead, title, seal and footer
 * live in Word's header and footer, so the body itself is empty and is where
 * the cursor starts: type straight onto the receipt, or print it blank.
 *
 * A .docx is a ZIP of XML parts; it is built here directly (a few parts and a
 * stored, uncompressed ZIP), so no document library is shipped to the browser.
 */

const NAVY = '1F3A5F'

type Brand = NonNullable<PrintPayload['brand']>

export interface BlankReceiptDocxInput {
  brand: Brand
  /** Settings → PDF footer note, printed above the company line. */
  footnote?: string
  /** Round letterhead mark, PNG. Omitted: no mark (text-only letterhead). */
  logoPng?: Uint8Array
  /** Faded seal for behind the page, PNG with transparency. */
  watermarkPng?: Uint8Array
}

/* ---------- Word XML ---------- */

const esc = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const W_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

/** Millimetres to twentieths of a point (Word's page unit) and to EMU (drawing unit). */
const twip = (mm: number) => Math.round((mm / 25.4) * 1440)
const emu = (mm: number) => Math.round(mm * 36000)

interface RunStyle {
  font?: string
  /** Points. */
  size?: number
  bold?: boolean
  color?: string
  caps?: boolean
  /** Extra letter spacing, points. */
  spacing?: number
}

function run(text: string, s: RunStyle = {}): string {
  const props = [
    s.font && `<w:rFonts w:ascii="${s.font}" w:hAnsi="${s.font}" w:cs="${s.font}"/>`,
    s.bold && '<w:b/><w:bCs/>',
    s.caps && '<w:caps/>',
    s.color && `<w:color w:val="${s.color}"/>`,
    s.spacing && `<w:spacing w:val="${Math.round(s.spacing * 20)}"/>`,
    s.size && `<w:sz w:val="${Math.round(s.size * 2)}"/><w:szCs w:val="${Math.round(s.size * 2)}"/>`,
  ]
    .filter(Boolean)
    .join('')
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
}

interface ParaStyle {
  align?: 'left' | 'center' | 'right'
  /** Space before / after, points. */
  before?: number
  after?: number
  /** Bottom / top rule: width in points and colour. */
  borderBottom?: [number, string]
  borderTop?: [number, string]
  /** Size of the paragraph mark, points — sets the height of an empty paragraph. */
  markSize?: number
}

function para(content: string, s: ParaStyle = {}): string {
  const border = (side: 'top' | 'bottom', b?: [number, string], space = 4) =>
    b ? `<w:${side} w:val="single" w:sz="${Math.round(b[0] * 8)}" w:space="${space}" w:color="${b[1]}"/>` : ''
  const borders = s.borderBottom || s.borderTop ? `<w:pBdr>${border('top', s.borderTop)}${border('bottom', s.borderBottom)}</w:pBdr>` : ''
  const props =
    borders +
    `<w:spacing w:before="${Math.round((s.before ?? 0) * 20)}" w:after="${Math.round((s.after ?? 0) * 20)}" w:line="240" w:lineRule="auto"/>` +
    (s.align ? `<w:jc w:val="${s.align}"/>` : '') +
    (s.markSize ? `<w:rPr><w:sz w:val="${Math.round(s.markSize * 2)}"/><w:szCs w:val="${Math.round(s.markSize * 2)}"/></w:rPr>` : '')
  return `<w:p><w:pPr>${props}</w:pPr>${content}</w:p>`
}

/** A picture in the text flow. */
function inlineImage(rId: string, id: number, sizeMm: number, name: string): string {
  const cx = emu(sizeMm)
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cx}"/><wp:docPr id="${id}" name="${name}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    picture(rId, id, cx, name) +
    `</wp:inline></w:drawing></w:r>`
  )
}

/**
 * A picture behind the text — the seal watermark — at a fixed place on the
 * page. Offsets rather than "centre", which more editors than Word honour.
 */
function backgroundImage(rId: string, id: number, sizeMm: number, leftMm: number, topMm: number, name: string): string {
  const cx = emu(sizeMm)
  return (
    `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" behindDoc="1" locked="1" layoutInCell="1" allowOverlap="1">` +
    `<wp:simplePos x="0" y="0"/>` +
    `<wp:positionH relativeFrom="page"><wp:posOffset>${emu(leftMm)}</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="page"><wp:posOffset>${emu(topMm)}</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${cx}" cy="${cx}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>` +
    `<wp:docPr id="${id}" name="${name}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    picture(rId, id, cx, name) +
    `</wp:anchor></w:drawing></w:r>`
  )
}

function picture(rId: string, id: number, cx: number, name: string): string {
  return (
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cx}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>`
  )
}

const NO_BORDERS =
  '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>'

/** A borderless table: `cells` = [width mm, cell XML properties, content]. */
function table(cells: [number, string, string][]): string {
  const total = cells.reduce((sum, [w]) => sum + twip(w), 0)
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/>${NO_BORDERS}<w:tblLayout w:type="fixed"/>` +
    `<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${cells.map(([w]) => `<w:gridCol w:w="${twip(w)}"/>`).join('')}</w:tblGrid><w:tr>` +
    cells.map(([w, props, content]) => `<w:tc><w:tcPr><w:tcW w:w="${twip(w)}" w:type="dxa"/>${props}</w:tcPr>${content}</w:tc>`).join('') +
    `</w:tr></w:tbl>`
  )
}

/** Usable width of the page: A4 less the two 14mm margins. */
const PAGE_W = 210
const MARGIN = 14
const BODY_W = PAGE_W - 2 * MARGIN

function contactLine(brand: Brand): string {
  return [brand.phone, brand.address, brand.email, brand.website]
    .map((value) => (value ?? '').trim())
    .filter(Boolean)
    .join('   ·   ')
}

function headerXml(input: BlankReceiptDocxInput): string {
  const { brand } = input
  const contact = contactLine(brand)
  const text =
    para(run(brand.name, { font: 'Georgia', size: 19, bold: true, color: NAVY, caps: true, spacing: 0.6 })) +
    (brand.tagline ? para(run(brand.tagline, { size: 8.5, bold: true, color: NAVY, caps: true, spacing: 1 }), { before: 2 }) : '') +
    (contact ? para(run(contact, { size: 7.8, color: '222222' }), { before: 2 }) : '')

  const LOGO = 17.5
  const letterhead = input.logoPng
    ? table([
        [LOGO + 3.5, `<w:tcBorders><w:right w:val="single" w:sz="12" w:space="0" w:color="${NAVY}"/></w:tcBorders><w:vAlign w:val="center"/>`, para(inlineImage('rIdLogo', 1, LOGO, 'Logo'))],
        [BODY_W - LOGO - 3.5, `<w:tcMar><w:left w:w="${twip(3.5)}" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/>`, text],
      ])
    : text

  // MONEY RECEIPT between two rules, like the printed template.
  const rule = para('', { borderBottom: [1.5, NAVY], markSize: 2 })
  const SIDE = 52
  const title = table([
    [SIDE, '<w:vAlign w:val="center"/>', rule],
    [BODY_W - 2 * SIDE, '<w:vAlign w:val="center"/>', para(run('Money Receipt', { font: 'Georgia', size: 17, bold: true, color: NAVY, caps: true, spacing: 5 }), { align: 'center' })],
    [SIDE, '<w:vAlign w:val="center"/>', rule],
  ])

  const watermark = input.watermarkPng ? backgroundImage('rIdSeal', 2, 130, (PAGE_W - 130) / 2, 0.58 * 297 - 65, 'Seal') : ''

  return (
    XML +
    `<w:hdr ${W_NS}>` +
    letterhead +
    // The navy rule under the letterhead; the seal is anchored to this paragraph.
    para(watermark, { borderBottom: [1.5, NAVY], after: 6 }) +
    title +
    para('', { after: 6 }) +
    `</w:hdr>`
  )
}

function footerXml(input: BlankReceiptDocxInput): string {
  const { brand, footnote } = input
  const line = brand.tagline ? `${brand.name} — ${brand.tagline}` : brand.name
  return (
    XML +
    `<w:ftr ${W_NS}>` +
    (footnote ? para(run(footnote, { size: 8, bold: true, color: '333333' }), { align: 'center', borderTop: [0.75, '999999'], after: 2 }) : '') +
    para(run(line, { size: 8, color: '666666' }), { align: 'center', ...(footnote ? {} : { borderTop: [0.75, '999999'] as [number, string] }) }) +
    `</w:ftr>`
  )
}

function documentXml(): string {
  const m = twip(MARGIN)
  return (
    XML +
    `<w:document ${W_NS}><w:body>` +
    // The body: one empty paragraph, where the cursor starts.
    `<w:p/>` +
    `<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/>` +
    `<w:pgSz w:w="${twip(210)}" w:h="${twip(297)}"/>` +
    `<w:pgMar w:top="${m}" w:right="${m}" w:bottom="${m}" w:left="${m}" w:header="${m}" w:footer="${m}" w:gutter="0"/>` +
    `</w:sectPr></w:body></w:document>`
  )
}

const STYLES =
  XML +
  `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
  `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>` +
  `<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  `</w:styles>`

function parts(input: BlankReceiptDocxInput): [string, string | Uint8Array][] {
  const images: [string, Uint8Array, string][] = []
  if (input.logoPng) images.push(['logo.png', input.logoPng, 'rIdLogo'])
  if (input.watermarkPng) images.push(['seal.png', input.watermarkPng, 'rIdSeal'])
  const imageRels = images
    .map(([file, , id]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${file}"/>`)
    .join('')
  const rels = (body: string) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`
  const title = `${input.brand.name} — Money Receipt`

  return [
    [
      '[Content_Types].xml',
      XML +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Default Extension="png" ContentType="image/png"/>` +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
        `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
        `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
        `<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
        `</Types>`,
    ],
    [
      '_rels/.rels',
      rels(
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
          `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`,
      ),
    ],
    [
      'docProps/core.xml',
      XML +
        `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
        `<dc:title>${esc(title)}</dc:title><dc:creator>${esc(input.brand.name)}</dc:creator></cp:coreProperties>`,
    ],
    ['word/document.xml', documentXml()],
    ['word/styles.xml', STYLES],
    [
      'word/_rels/document.xml.rels',
      rels(
        `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
          `<Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>` +
          `<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>`,
      ),
    ],
    ['word/header1.xml', headerXml(input)],
    ['word/_rels/header1.xml.rels', rels(imageRels)],
    ['word/footer1.xml', footerXml(input)],
    ...images.map(([file, bytes]) => [`word/media/${file}`, bytes] as [string, Uint8Array]),
  ]
}

/* ---------- ZIP (stored, no compression) ---------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function zipStored(files: [string, string | Uint8Array][]): Uint8Array {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  // 1 Jan 2026, 00:00 in MS-DOS format: a fixed stamp keeps every download identical.
  const dosTime = 0
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1

  for (const [name, content] of files) {
    const nameBytes = encoder.encode(name)
    const data = typeof content === 'string' ? encoder.encode(content) : content
    const crc = crc32(data)

    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true) // version needed
    local.setUint16(6, 0x0800, true) // UTF-8 names
    local.setUint16(8, 0, true) // stored
    local.setUint16(10, dosTime, true)
    local.setUint16(12, dosDate, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, data.length, true)
    local.setUint16(26, nameBytes.length, true)
    local.setUint16(28, 0, true)
    chunks.push(new Uint8Array(local.buffer), nameBytes, data)

    const entry = new DataView(new ArrayBuffer(46))
    entry.setUint32(0, 0x02014b50, true)
    entry.setUint16(4, 20, true) // version made by
    entry.setUint16(6, 20, true)
    entry.setUint16(8, 0x0800, true)
    entry.setUint16(10, 0, true)
    entry.setUint16(12, dosTime, true)
    entry.setUint16(14, dosDate, true)
    entry.setUint32(16, crc, true)
    entry.setUint32(20, data.length, true)
    entry.setUint32(24, data.length, true)
    entry.setUint16(28, nameBytes.length, true)
    entry.setUint32(42, offset, true)
    central.push(new Uint8Array(entry.buffer), nameBytes)

    offset += 30 + nameBytes.length + data.length
  }

  const centralSize = central.reduce((sum, c) => sum + c.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)

  const all = [...chunks, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((sum, c) => sum + c.length, 0))
  let at = 0
  for (const c of all) {
    out.set(c, at)
    at += c.length
  }
  return out
}

/** The .docx file's bytes. */
export function buildBlankReceiptDocx(input: BlankReceiptDocxInput): Uint8Array {
  return zipStored(parts(input))
}

/* ---------- In the browser ---------- */

/**
 * Draws an image as a round PNG — the letterhead mark and the seal are both
 * shown cropped to a circle — at `opacity` (the seal is faint, as in print).
 * Word does not read WebP, so the bundled logo has to be converted anyway.
 */
async function roundPng(src: string, px: number, opacity = 1): Promise<Uint8Array> {
  const response = await fetch(src)
  if (!response.ok) throw new Error(`logo ${response.status}`)
  const bitmap = await createImageBitmap(await response.blob())
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = px
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.beginPath()
  ctx.arc(px / 2, px / 2, px / 2, 0, Math.PI * 2)
  ctx.clip()
  ctx.globalAlpha = opacity
  // object-fit: contain
  const scale = Math.min(px / bitmap.width, px / bitmap.height)
  const w = bitmap.width * scale
  const h = bitmap.height * scale
  ctx.drawImage(bitmap, (px - w) / 2, (px - h) / 2, w, h)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('no png')
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * Builds the Word template for `brand` and hands it to the browser as a download.
 *
 * `mark` is the company's bundled round mark — the letterhead logo when no
 * logo was uploaded, and the faint seal behind the page. Bhuiyan Traders'
 * logo unless given; Bhuiyan Industry passes its company seal, the same mark
 * its printed letterhead uses.
 */
export async function downloadBlankReceiptDocx(brand: Brand, footnote?: string, mark: string = tradersLogo): Promise<void> {
  // The uploaded logo when there is one (as on the printed letterhead), else the bundled one.
  const logoPng = await roundPng(brand.logoUrl || mark, 240).catch(() =>
    brand.logoUrl ? roundPng(mark, 240).catch(() => undefined) : undefined,
  )
  const watermarkPng = await roundPng(mark, 900, 0.18).catch(() => undefined)

  const bytes = buildBlankReceiptDocx({ brand, footnote, logoPng, watermarkPng })
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${brand.name.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '')}-Money-Receipt-Template.docx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
