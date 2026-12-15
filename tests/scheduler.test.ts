import { describe, expect, it } from 'vitest'
import { nextJakartaRun, syncTranslates } from '../shared/utils/scheduler'
import { checkSyncMode, syncFields } from '../server/services/schedule-settings'

describe('daily novel scheduler', () => {
  it('honors the per-title mode, including schedules that predate the setting', () => {
    expect(syncTranslates('NOVEL', true, null)).toBe(true)
    expect(syncTranslates('NOVEL', false, null)).toBe(false)
    expect(syncTranslates('NOVEL', true, false)).toBe(false)
    expect(syncTranslates('NOVEL', true, true)).toBe(true)
    expect(syncTranslates('NOVEL', false, true)).toBe(false)
    expect(syncTranslates('MANGA', true, true)).toBe(false)
    expect(syncTranslates('MANGA', true)).toBe(false)
  })

  it('accepts a mode-only edit and rejects invalid mode values or manga translation', () => {
    const patch = syncFields.partial()
    expect(patch.parse({ translateAfterDownload: false })).toEqual({ translateAfterDownload: false })
    expect(patch.parse({ localTime: '06:40' })).toEqual({ localTime: '06:40' })
    for (const bad of [null, 'true', 'false', 0, 1]) {
      expect(patch.safeParse({ translateAfterDownload: bad }).success).toBe(false)
    }
    expect(() => checkSyncMode('MANGA', true)).toThrow('Only novels')
    expect(() => checkSyncMode('NOVEL', false)).not.toThrow()
  })

  it('starts at the selected Jakarta time tomorrow', () => {
    const from = new Date('2026-08-31T10:00:00.000Z') // 17:00 in Jakarta
    expect(nextJakartaRun('06:00', from).toISOString()).toBe('2026-08-31T23:00:00.000Z')
  })

  it('preserves a custom daily time', () => {
    const from = new Date('2026-12-31T20:00:00.000Z') // 03:00 Jan 1 in Jakarta
    expect(nextJakartaRun('21:30', from).toISOString()).toBe('2027-01-02T14:30:00.000Z')
  })
})
