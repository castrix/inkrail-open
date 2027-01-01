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

describe('custom source intervals', () => {
  afterEach(() => { vi.useRealTimers();vi.resetAllMocks() })
  it('keeps the existing chapter, page and media defaults for legacy settings', async()=>{
    const {defaultDownloadDelay}=await import('../server/services/download-settings')
    expect(['NOVEL','MANGA','FORUM','REELS'].map(defaultDownloadDelay)).toEqual([3500,350,0,0])
    read.mockResolvedValue('{"rateLimit":false,"delayMs":1250}')
    expect(await setDownloadSettings('wtr-lab',true)).toEqual({source:'wtr-lab',rateLimit:true,delayMs:1250})
    expect(await setDownloadSettings('wtr-lab',true,null)).toEqual({source:'wtr-lab',rateLimit:true})
    await expect(setDownloadSettings('wtr-lab',true,-1)).rejects.toThrow()
    await expect(setDownloadSettings('wtr-lab',true,1.5)).rejects.toThrow()
  })
  it('applies new delays to workers already queued and isolates other sources',async()=>{
    vi.useFakeTimers()
    let novel=8500
    read.mockImplementation(async (path:string)=>JSON.stringify({rateLimit:true,delayMs:path.includes('change-me')?novel:125}))
    const ready:string[]=[]
    const start=(s:string,i:number)=>paceChapterStart(s).then(()=>ready.push(s+i))
    const all=[start('change-me',1),start('change-me',2),start('change-me',3),start('other',1),start('other',2)]
    await vi.advanceTimersByTimeAsync(126)
    expect(ready).toEqual(['change-me1','other1','other2'])
    novel=1500
    await vi.advanceTimersByTimeAsync(1373)
    expect(ready.length).toBe(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(ready.at(-1)).toBe('change-me2')
    await vi.advanceTimersByTimeAsync(1500)
    await Promise.all(all)
    expect(ready.at(-1)).toBe('change-me3')
  })
  it('uses the page setting and permits zero extra time',async()=>{
    const {paceDownload}=await import('../server/services/download-settings')
    vi.useFakeTimers()
    read.mockResolvedValue('{"rateLimit":true,"delayMs":620}')
    let done=false
    const wait=paceDownload('pages').then(()=>{done=true})
    await vi.advanceTimersByTimeAsync(619)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await wait
    read.mockResolvedValue('{"rateLimit":true,"delayMs":0}')
    await paceDownload('pages')
    expect(vi.getTimerCount()).toBe(0)
  })
})
