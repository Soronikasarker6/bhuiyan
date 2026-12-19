import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { DEFAULT_COMPANY_PROFILE } from '@/hooks/useCompanyProfile'
import { PrintProvider, usePrint, type BlankReceiptTemplate } from '@/features/reports/PrintSheet'

/**
 * The Traders blank money receipt: a pre-printed form to fill in by hand.
 *
 * What matters is that it is printed under the Traders letterhead (not
 * Bhuiyan Industry's), and that its body stays empty: no fields, no date, no
 * amount, no record of any kind, the whole page free to write on.
 */

vi.mock('@/hooks/useCompanyProfile', async (original) => {
  const actual = await original<typeof import('@/hooks/useCompanyProfile')>()
  return { ...actual, useCompanyProfile: () => ({ profile: actual.DEFAULT_COMPANY_PROFILE }) }
})

afterEach(cleanup)

const TRADERS = { name: 'BHUIYAN TRADERS', tagline: 'Limestone Import & Trading', phone: '01700-000000' }

function openTemplate(template: BlankReceiptTemplate) {
  let print!: ReturnType<typeof usePrint>['print']
  function Grab() {
    print = usePrint().print
    return null
  }
  const view = render(
    <PrintProvider>
      <Grab />
    </PrintProvider>,
  )
  act(() => print(template))
  const sheet = view.container.querySelector('.print-sheet') as HTMLElement
  return { sheet, text: sheet.textContent ?? '' }
}

describe('Blank money receipt template', () => {
  it('prints one page: letterhead, title, an empty body and the footer', () => {
    const { sheet } = openTemplate({ template: 'blank-money-receipt', brand: TRADERS })

    expect(sheet.querySelectorAll('.print-page')).toHaveLength(1)
    expect(sheet.querySelector('.blank-receipt-title')?.textContent).toBe('Money Receipt')

    const body = sheet.querySelector('.blank-receipt-body')
    expect(body).not.toBeNull()
    expect(body?.childElementCount).toBe(0)
    expect(body?.textContent).toBe('')

    // Nothing between the title and the footer but the empty body.
    const content = sheet.querySelector('.blank-receipt') as HTMLElement
    const parts = [...content.children].map((el) => el.className || el.tagName.toLowerCase())
    expect(parts.slice(-3)).toEqual(['blank-receipt-title', 'blank-receipt-body', 'blank-receipt-footer'])
    for (const label of ['Receipt No.', 'Amount', 'Cheque', 'Signature']) {
      expect(content.textContent).not.toContain(label)
    }
  })

  it('uses the Traders letterhead, not Bhuiyan Industry', () => {
    const { text } = openTemplate({ template: 'blank-money-receipt', brand: TRADERS })

    expect(text).toContain('BHUIYAN TRADERS')
    expect(text).toContain('Limestone Import & Trading')
    expect(text).toContain('01700-000000')
    expect(text).not.toContain(DEFAULT_COMPANY_PROFILE.name)
  })

  it('stays blank — no print date, figures or records', () => {
    const { sheet, text } = openTemplate({ template: 'blank-money-receipt', brand: TRADERS })

    expect(text).not.toMatch(/Generated on|Printed on/i)
    expect(text).not.toMatch(/\d{1,2} [A-Z][a-z]{2} \d{4}/) // e.g. 16 Dec 2026
    expect(text).not.toMatch(/\d[\d,]*\.\d{2}/) // no money figures
    expect(sheet.querySelector('table')).toBeNull()
  })

  it('adds the configured PDF footnote when there is one', () => {
    const { text } = openTemplate({
      template: 'blank-money-receipt',
      brand: TRADERS,
      footnote: 'Cheques subject to realisation.',
    })

    expect(text).toContain('Cheques subject to realisation.')
  })

  it("prints under Bhuiyan Industry's own letterhead when no brand is given (Industry receipts)", () => {
    const { sheet, text } = openTemplate({ template: 'blank-money-receipt' })

    expect(text).toContain(DEFAULT_COMPANY_PROFILE.name)
    expect(text).not.toContain('BHUIYAN TRADERS')
    expect(sheet.querySelectorAll('.print-page')).toHaveLength(1)
    expect(sheet.querySelector('.blank-receipt-title')?.textContent).toBe('Money Receipt')
    expect(sheet.querySelector('.blank-receipt-body')?.textContent).toBe('')
    expect(text).not.toMatch(/\d[\d,]*\.\d{2}/) // still blank — no figures
  })
})
