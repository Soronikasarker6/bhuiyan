import { describe, expect, it } from 'vitest'
import { buildBlankReceiptDocx, zipStored } from '@/features/receipts/blankReceiptDocx'
import { DEFAULT_COMPANY_PROFILE } from '@/hooks/useCompanyProfile'

/**
 * The blank Money Receipt as a Word file. A .docx is a ZIP of XML parts, so
 * these open the ZIP the way Word does and check what Word reads: every part
 * is there and is well-formed XML, the Traders letterhead is in the page
 * header, and the body — where the cursor starts — is empty.
 */

/** Reads a stored (uncompressed) ZIP from its central directory, checking each CRC. */
function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = bytes.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const files = new Map<string, Uint8Array>()
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50)
    const crc = view.getUint32(at + 16, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const data = bytes.subarray(start, start + size)
    expect(crc32(data), name).toBe(crc)
    files.set(name, data)
    at += 46 + nameLength
  }
  return files
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of bytes) {
    c ^= byte
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

const text = (files: Map<string, Uint8Array>, name: string) => new TextDecoder().decode(files.get(name))

function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
  return doc
}

/** The visible text of a Word part. */
const wordText = (xml: string) =>
  [...parse(xml).getElementsByTagName('w:t')].map((t) => t.textContent).join('|')

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const TRADERS = {
  name: 'BHUIYAN TRADERS',
  tagline: 'Limestone Import & Trading',
  phone: '01700-000000',
  address: 'Demo Road, Sylhet',
  email: 'info@example.test',
}

describe('Blank money receipt — Word file', () => {
  const files = unzip(buildBlankReceiptDocx({ brand: TRADERS, logoPng: PNG, watermarkPng: PNG, footnote: 'Cheques subject to realisation.' }))

  it('has every part Word needs, all well-formed', () => {
    for (const part of [
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
      'word/styles.xml',
      'word/_rels/document.xml.rels',
      'word/header1.xml',
      'word/_rels/header1.xml.rels',
      'word/footer1.xml',
      'docProps/core.xml',
    ]) {
      expect(files.has(part), part).toBe(true)
      parse(text(files, part))
    }
    expect(files.keys().next().value).toBe('[Content_Types].xml')
  })

  it('is an A4 page with 14mm margins, like the printed template', () => {
    const doc = text(files, 'word/document.xml')
    expect(doc).toContain('<w:pgSz w:w="11906" w:h="16838"/>')
    expect(doc).toContain('w:top="794" w:right="794" w:bottom="794" w:left="794"')
  })

  it('leaves the body empty', () => {
    const body = parse(text(files, 'word/document.xml')).getElementsByTagName('w:body')[0]
    const paragraphs = body.getElementsByTagName('w:p')
    expect(paragraphs).toHaveLength(1)
    expect(paragraphs[0].textContent).toBe('')
    expect(body.getElementsByTagName('w:tbl')).toHaveLength(0)
  })

  it('puts the Traders letterhead in the header, with no MONEY RECEIPT title line', () => {
    const header = wordText(text(files, 'word/header1.xml'))
    expect(header).toContain('BHUIYAN TRADERS')
    expect(header).toContain('Limestone Import & Trading')
    expect(header).toContain('01700-000000')
    expect(header).toContain('Demo Road, Sylhet')
    expect(header).toContain('info@example.test')
    expect(header).not.toMatch(/money receipt/i)
    // Only the letterhead table is left: the title's three-cell table is gone.
    expect(parse(text(files, 'word/header1.xml')).getElementsByTagName('w:tbl')).toHaveLength(1)
    expect(header).not.toContain('BHUIYAN INDUSTRY')
    expect(header).not.toMatch(/\d{1,2} [A-Z][a-z]{2} \d{4}/) // no print date
  })

  it('puts the footnote and company line in the footer', () => {
    expect(wordText(text(files, 'word/footer1.xml'))).toBe('Cheques subject to realisation.|BHUIYAN TRADERS — Limestone Import & Trading')
  })

  it('embeds the logo and the seal behind the page', () => {
    expect(files.get('word/media/logo.png')).toEqual(PNG)
    expect(files.get('word/media/seal.png')).toEqual(PNG)
    const rels = text(files, 'word/_rels/header1.xml.rels')
    expect(rels).toContain('Id="rIdLogo"')
    expect(rels).toContain('Id="rIdSeal"')
    expect(text(files, 'word/header1.xml')).toContain('behindDoc="1"')
  })

  it('still builds without images or contact details', () => {
    const bare = unzip(buildBlankReceiptDocx({ brand: { name: 'BHUIYAN TRADERS' } }))
    expect([...bare.keys()].some((name) => name.startsWith('word/media/'))).toBe(false)
    expect(wordText(text(bare, 'word/header1.xml'))).toBe('BHUIYAN TRADERS')
    parse(text(bare, 'word/_rels/header1.xml.rels'))
  })

  it('escapes company text so a name with & or < cannot break the file', () => {
    const odd = unzip(buildBlankReceiptDocx({ brand: { name: 'A & B <Traders>', tagline: '"Best"' } }))
    expect(wordText(text(odd, 'word/header1.xml'))).toContain('A & B <Traders>')
  })

  it('writes a valid ZIP for any content', () => {
    const zip = unzip(zipStored([['a.txt', 'hello'], ['ü/b.bin', new Uint8Array([0, 255])]]))
    expect(new TextDecoder().decode(zip.get('a.txt'))).toBe('hello')
    expect(zip.get('ü/b.bin')).toEqual(new Uint8Array([0, 255]))
  })
})

describe('Blank money receipt — Word file for Bhuiyan Industry', () => {
  // The Industry screen passes its own company profile as the brand.
  const files = unzip(buildBlankReceiptDocx({ brand: { ...DEFAULT_COMPANY_PROFILE, logoUrl: null }, logoPng: PNG, watermarkPng: PNG }))

  it('carries the Industry letterhead, not Traders, with an empty body', () => {
    const header = wordText(text(files, 'word/header1.xml'))
    expect(header).toContain(DEFAULT_COMPANY_PROFILE.name)
    expect(header).not.toMatch(/money receipt/i)
    expect(header).not.toContain('BHUIYAN TRADERS')
    expect(wordText(text(files, 'word/footer1.xml'))).toContain(DEFAULT_COMPANY_PROFILE.name)

    const body = parse(text(files, 'word/document.xml')).getElementsByTagName('w:body')[0]
    expect(body.getElementsByTagName('w:p')).toHaveLength(1)
    expect(body.textContent).toBe('')
  })
})

