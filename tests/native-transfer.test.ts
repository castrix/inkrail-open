import { describe, expect, it } from 'vitest'
import { setTimeout as wait } from 'node:timers/promises'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { transferFailure } from '../server/services/download-batch'
import { withNativeTransfer } from '../server/services/native-transfer'
import { cachedPreviewImage, cachedCoverImage, acceptsWebp, originalOrLoad } from '../server/services/source-cover-images'
import { mangaCoverPath, mangaPagePath } from '../server/services/storage'

describe('shared native source transfers', () => {
  it('keeps the actual file format for locator-based originals and covers', async () => {
    const novel = {slug:'fixture',sourceSite:'bench',sourceNovelId:'1'}
    const sourceUrl = 'https://source.example/read/12/44#inkrail-page=1&count=2'
    const bytes = await sharp({ create:{width:8,height:8,channels:3,background:'#403060'} }).webp().toBuffer()
    expect(mangaPagePath(novel,{position:1,sourceUrl},bytes)).toMatch(/000001\.webp$/)
    expect(mangaCoverPath(novel,sourceUrl,bytes)).toMatch(/cover\.webp$/)
    expect(() => mangaPagePath(novel,{position:2,sourceUrl},Buffer.from('<html>'))).toThrow('supported image')
  })
  it('bounds each site across independent jobs, and leaves foreground work alone', async () => {
    const counts = new Map<string,number>(), peak = new Map<string,number>()
    let global = 0, max = 0
    let release!: () => void
    const ready = new Promise<void>(resolve => { release = resolve })
    const jobs = ['one','two','three','four'].flatMap(source =>
      Array.from({length:12},() => withNativeTransfer(source, source === 'one' ? 'chapter' : 'asset', 'download', async () => {
        const count = (counts.get(source) || 0) + 1
        counts.set(source,count)
        peak.set(source,Math.max(peak.get(source) || 0,count))
        max = Math.max(++global,max)
        await ready
        counts.set(source, counts.get(source)! - 1)
        global--
      })))
    await wait(1)
    try {
      expect(global).toBe(12)
      const visible = () => Promise.resolve('foreground')
      await expect(withNativeTransfer('one','asset',undefined,visible)).resolves.toBe('foreground')
      await expect(withNativeTransfer('tachi-kei.1','asset','download',visible)).resolves.toBe('foreground')
    } finally { release(); await Promise.all(jobs) }
    expect(max).toBe(12)
    expect(peak.get('one')).toBe(3)
    expect(peak.get('two')).toBe(4)
  })
  it('honors a publisher cooldown across workers without blocking other sources', async () => {
    const limited = () => withNativeTransfer('busy','asset','download',async () => {
      throw Object.assign(new Error('Publisher limit'),{statusCode:429,data:{retryAfterMs:60000}})
    })
    await expect(limited()).rejects.toMatchObject({statusCode:429, data:{ origin:'source', retryAt:expect.any(Number) }})
    const retry = (source:string) => withNativeTransfer(source,'asset','download',async()=>true)
    await expect(retry('busy')).rejects.toMatchObject({statusCode:429, data:{ origin:'cooldown', retryAt:expect.any(Number) }})
    await expect(retry('other')).resolves.toBe(true)
  })
  it('identifies the actual HTTP response separately from requests held on this PC', async () => {
    const requests = Array.from({length:4}, () => withNativeTransfer('gated','chapter',undefined,async () => {
      throw Object.assign(new Error('Throttled'), {statusCode:429, data:{ retryAfterMs:45000 }})
    }).catch(err => transferFailure('gated', err, 'Chapter 42').error))
    const messages = await Promise.all(requests)
    expect(messages[0]).toMatch(/Chapter 42 · Source returned HTTP 429.*Cooldown until .* WIB/)
    expect(messages[3]).toMatch(/Inkrail held this request/)
    expect(messages[3]).not.toMatch(/HTTP 429/)
  })
  it('drops queued requests on a challenge and accepts new work after recovery', async () => {
    let attempts = 0
    const results = await Promise.allSettled(Array.from({length:20},()=>withNativeTransfer('blocked','chapter',undefined,async () => {
      attempts++
      throw Object.assign(new Error('Access'),{data:{code:'WAITING_FOR_ACCESS'}})
    })))
    expect(attempts).toBe(3)
    expect(results.every(r => r.status==='rejected')).toBe(true)
    await expect(withNativeTransfer('blocked','chapter',undefined,async () => true)).resolves.toBe(true)
  })
})

describe('native image variants', () => {
  it('coalesces a grid, cover and reader and preserves full original bytes', async () => {
    const image = await sharp(randomBytes(720*960*3),{raw:{width:720,height:960,channels:3}}).jpeg().toBuffer()
    let requests=0
    const load=async()=>{requests++;return {binary:image,contentType:'image/jpeg'}}
    const [card,other,cover,reader]=await Promise.all([
      cachedPreviewImage('large',load),cachedPreviewImage('large',load),cachedCoverImage('large',load),originalOrLoad('large',load)
    ])
    expect(card.binary).toBe(other.binary)
    expect(card.binary.length).toBeLessThan(image.length)
    expect(card.contentType).toBe('image/webp')
    expect(await sharp(card.binary).metadata()).toMatchObject({width:384,height:512})
    expect(cover.binary).toBe(image)
    expect(reader.binary).toBe(image)
    expect(requests).toBe(1)
  })
  it('skips tiny, animated and unsupported images', async () => {
    expect(acceptsWebp('image/avif,image/webp,*/*')).toBe(true)
    expect(acceptsWebp('image/webp;q=0.0,image/png')).toBe(false)
    expect(acceptsWebp('*/*')).toBe(false)
    for (const [type,bytes] of [['png',900],['gif',80000],['jpeg',90000]] as const) {
      const original={binary:Buffer.alloc(bytes),contentType:'image/'+type}
      await expect(cachedPreviewImage(type,async()=>original)).resolves.toBe(original)
    }
  })
})
