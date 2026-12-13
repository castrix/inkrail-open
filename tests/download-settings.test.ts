import { afterEach, describe, expect, it, vi } from 'vitest'
const read = vi.hoisted(() => vi.fn())
vi.mock('node:fs/promises', () => ({ readFile: read, mkdir: vi.fn(), writeFile: vi.fn(), rename: vi.fn() }))
vi.mock('../server/services/storage', () => ({ dataRoot: () => '/tmp/inkrail-test' }))
import { getDownloadSettings, waitDownloadCooldown, paceChapterStart, holdChapterStarts, chapterIntervalMs, setDownloadSettings } from '../server/services/download-settings'
describe('download cooldown toggle', () => {
  afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })
  it('defaults new sources to rate limiting on', async () => {
    read.mockRejectedValue(Object.assign(new Error('Missing'), { code: 'ENOENT' }))
    expect(await getDownloadSettings('hitomi')).toEqual({ source: 'hitomi', rateLimit: true })
  })
  it('skips the entire cooldown when disabled', async () => {
    vi.useFakeTimers()
    read.mockResolvedValue('{"rateLimit":false}')
    await waitDownloadCooldown('nhentai', 120_000)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('shares the chapter interval across concurrent workers for one source only', async () => {
    vi.useFakeTimers()
    read.mockResolvedValue('{"rateLimit":true}')
    const ready:string[] = []
    const start = (id:string, source='fiction') => paceChapterStart(source).then(() => ready.push(id))
    const waits = [start('a'), start('b'), start('c'), start('d','stories')]
    await vi.advanceTimersByTimeAsync(chapterIntervalMs - 1)
    expect(ready).toEqual(['a','d'])
    await vi.advanceTimersByTimeAsync(1)
    expect(ready).toEqual(['a','d','b'])
    await vi.advanceTimersByTimeAsync(chapterIntervalMs)
    await Promise.all(waits)
    expect(ready).toEqual(['a','d','b','c'])
  })
  it('halts reserved chapter requests on verification and permits an explicit retry', async () => {
    vi.useFakeTimers()
    read.mockResolvedValue('{"rateLimit":true}')
    await paceChapterStart('novels')
    const waiting = expect(paceChapterStart('novels')).rejects.toThrow('WAITING_FOR_ACCESS')
    await vi.advanceTimersByTimeAsync(10)
    holdChapterStarts('novels')
    await vi.advanceTimersByTimeAsync(1000)
    await waiting
    await paceChapterStart('novels')
    expect(vi.getTimerCount()).toBe(0)
  })
  it('releases queued reservations when a source is switched off', async () => {
    vi.useFakeTimers()
    read.mockResolvedValue('{"rateLimit":true}')
    await paceChapterStart('manual')
    const waiting = paceChapterStart('manual')
    await vi.advanceTimersByTimeAsync(1)
    await setDownloadSettings('manual',false)
    read.mockResolvedValue('{"rateLimit":false}')
    await vi.advanceTimersByTimeAsync(1000)
    await waiting
    await Promise.all([paceChapterStart('manual'),paceChapterStart('manual')])
    expect(vi.getTimerCount()).toBe(0)
  })
  it('releases an active cooldown when the toggle changes', async () => {
    vi.useFakeTimers()
    read.mockResolvedValueOnce('{"rateLimit":true}').mockResolvedValue('{"rateLimit":false}')
    let finished = false
    const pending = waitDownloadCooldown('hitomi', 120_000).then(() => { finished = true })
    await vi.advanceTimersByTimeAsync(999)
    expect(finished).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await pending
    expect(finished).toBe(true)
  })
})
