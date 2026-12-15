import { describe, expect, it } from 'vitest'
import { readerNameLookup } from '../server/utils/reader-name-lookup'

describe('reader name prefilter', () => {
  it('agrees with a full scan for shared prefixes, aliases, Unicode and overlapping terms', () => {
    const text = 'Kiara arrived. Kiran 🚂 新城。\r\nKIKIra 霞城 \u{2000B}雪 🚂夜 Élodie\r\n'
    const terms = ['KIARA', 'Ki', 'Kira', 'Kiar', 'Kieran', '新城', '新村', '城', '\u{2000B}雪', '🚂夜', '🚂星', 'KiKiRa', 'ÉLODIE', '城。\nki', 'ira', 'ra ']
    for (const count of [1, 127, 128, 1200]) {
      const matches = readerNameLookup(text, count)
      for (const term of terms) expect(matches(term)).toBe(text.replace(/\r/g, '').toLocaleLowerCase().includes(term.toLocaleLowerCase()))
    }
  })
  it('handles empty or unusually long chapters without trimming the text', () => {
    expect(readerNameLookup('', 200)('missing')).toBe(false)
    const matches = readerNameLookup('ab'.repeat(70000) + 'north wind', 1200)
    expect(matches('North Wind')).toBe(true)
    expect(matches('north sea')).toBe(false)
  })
})
