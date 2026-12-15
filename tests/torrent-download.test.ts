import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import prisma from '../server/lib/prisma'
import * as extensions from '../server/services/extensions'
import * as jobControl from '../server/services/job-cancellation'
import { imageContentType, imageFormat } from '../server/utils/image-format'
import { processTorrentDownloadJob, torrentInfoHash } from '../server/services/torrent-download'

describe('torrent downloads', () => {
  it('uses the exact bencoded info dictionary for the BitTorrent v1 hash', () => {
    const info = Buffer.from('d4:name4:test6:lengthi1ee')
    const torrent = Buffer.concat([Buffer.from('d8:announce13:https://test/4:info'), info, Buffer.from('e')])
    expect(torrentInfoHash(torrent)).toBe(createHash('sha1').update(info).digest('hex'))
  })

  it('rejects a torrent without an info dictionary', () => {
    expect(() => torrentInfoHash(Buffer.from('d4:name4:teste'))).toThrow('no info dictionary')
  })
})

describe('source-directed torrent handoff', () => {
  const manifest = { capabilities:['asset','torrent','torrentFallback'] }
  const fixture = { source:'unrelated-source', sourceNovelId:'book' }
  const torrent = Buffer.from('d4:infod4:name4:testee')
  const hash = torrentInfoHash(torrent)
  const info = { hash, progress:0, amount_left:300, state:'stalledDL', num_seeds:0 }
  let root: string

  async function setup() {
    root = await mkdtemp(join(tmpdir(), 'inkrail-bt-'))
    vi.stubEnv('DATA_DIR', root)
    vi.stubEnv('INKRAIL_QBITTORRENT_URL','http://127.0.0.1:5000')
    vi.stubEnv('INKRAIL_QBITTORRENT_USERNAME','')
    vi.stubEnv('INKRAIL_QBITTORRENT_PASSWORD','')
    const job = { id:'j', status:'RUNNING', novelId:'gallery', payload:JSON.stringify({ ...fixture, torrent:{ seeds:3 } }) }
    vi.spyOn(prisma.scrapeJob,'updateManyAndReturn').mockResolvedValue([job] as any)
    vi.spyOn(prisma.scrapeJob,'findUniqueOrThrow').mockResolvedValue(job as any)
    vi.spyOn(jobControl,'finishCancellation').mockResolvedValue(false)
    vi.spyOn(prisma.scrapeJob,'update').mockResolvedValue(job as any)
    const route = vi.spyOn(prisma.scrapeJob,'updateMany').mockResolvedValue({ count:1 })
    vi.spyOn(prisma.novel,'findUniqueOrThrow').mockResolvedValue({
      id:'gallery', sourceSite:fixture.source, sourceNovelId:fixture.sourceNovelId, sourceUrl:'https://example.org/book'
    } as any)
    const invoke = vi.spyOn(extensions,'invokeSource').mockResolvedValue({
      name:'Test', seeds:3, sourceUrl:'https://example.org/a.torrent', base64:torrent.toString('base64')
    })
    const request = vi.fn().mockResolvedValueOnce(new Response('v5.1.0'))
    vi.stubGlobal('fetch',request)
    return { route, invoke, request }
  }

  afterEach(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    if (root) await rm(root,{ recursive:true, force:true })
  })

  it('routes a client that disappears after selection but never swallows local indexing errors', async () => {
    const { request, invoke, route } = await setup()
    request.mockResolvedValueOnce(Response.json([info])).mockRejectedValueOnce(new Error('fetch failed'))
    await processTorrentDownloadJob('j', manifest)
    expect(invoke).toHaveBeenCalledWith(fixture.source,'torrent',{ id:'book', allowImageFallback:true, previousSeeds:3 })
    expect(route).toHaveBeenCalledWith({
      where: { id:'j', type:'DOWNLOAD_TORRENT', status:'RUNNING' },
      data: expect.objectContaining({ type:'DOWNLOAD_MANGA', status:'PENDING', payload:JSON.stringify({torrentFallback:'torrent-client-unavailable'}) })
    })

    route.mockClear()
    const done = { ...info, progress:1, amount_left:0, save_path:root }
    request.mockResolvedValueOnce(new Response('v5.1.0')).mockResolvedValueOnce(Response.json([done]))
      .mockResolvedValueOnce(Response.json([done])).mockResolvedValueOnce(Response.json([{name:'../outside.jpg',progress:1}]))
    await expect(processTorrentDownloadJob('j', manifest)).rejects.toThrow('escaped')
    expect(route).toHaveBeenCalledTimes(1)
    expect(route).toHaveBeenCalledWith({ where:{id:'j',status:'RUNNING'},
      data:expect.objectContaining({status:'FAILED',error:expect.stringContaining('escaped')}) })
    expect(route.mock.calls[0]![0].data).not.toHaveProperty('type')
  })

  it('switches only after sustained zero progress with no seeds, even if the listing advertised seeds', async () => {
    const { request, route } = await setup()
    vi.useFakeTimers({ toFake:['Date','setTimeout','clearTimeout'] })
    request.mockImplementation(async () => Response.json([info]))
    const done = processTorrentDownloadJob('j', manifest)
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3))
    await vi.advanceTimersByTimeAsync(116_000)
    expect(route).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(4000)
    await done
    expect(route).toHaveBeenCalledWith(expect.objectContaining({
      data:expect.objectContaining({ payload:JSON.stringify({torrentFallback:'torrent-stalled'}) })
    }))
  })

  it('does not force page downloads on an ordinary torrent extension', async () => {
    const { request, route, invoke } = await setup()
    request.mockReset().mockRejectedValueOnce(new Error('Connection refused'))
    await expect(processTorrentDownloadJob('j', {capabilities:['torrent']})).rejects.toThrow('Connection refused')
    expect(invoke).toHaveBeenCalledWith(fixture.source,'torrent',{id:'book'})
    expect(route).toHaveBeenCalledTimes(1)
    expect(route).toHaveBeenCalledWith({ where:{id:'j',status:'RUNNING'},
      data:expect.objectContaining({status:'FAILED',error:'qBittorrent unavailable: Connection refused'}) })
    expect(route.mock.calls[0]![0].data).not.toHaveProperty('type')
  })

  it('preserves the image format of a page addressed by an opaque URL', () => {
    const webp = Buffer.from('RIFF....WEBP')
    expect(imageFormat(webp)).toBe('webp')
    expect(imageContentType(webp,'https://example.org/page/123')).toBe('image/webp')
    expect(imageFormat(Buffer.from('not an image'))).toBeUndefined()
  })
})
