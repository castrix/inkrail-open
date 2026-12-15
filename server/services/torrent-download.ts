import { beginJob, checkCancellation, finishCancellation } from './job-cancellation'
import { jobFailure } from './job-error'
import type { TorrentFallbackReason } from '../../extensions/sdk'
import { galleryImageJob, supportsTorrentFallback } from './torrent-fallback'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { z } from 'zod'
import prisma from '../lib/prisma'
import { imageEntry, listArchiveImages, naturalOrder, archiveImagePath } from './archive-files'
import { invokeSource } from './extensions'
import { dataRoot, mangaPagePath } from './storage'

const torrentSchema = z.object({
  base64: z.string().min(1),
  name: z.string().min(1).max(500),
  seeds: z.number().int().nonnegative(),
  sourceUrl: z.string().url()
})
const archivePattern = /\.(zip|cbz|7z|cb7|rar|cbr|tar)$/i
class TorrentUnavailable extends Error {
  constructor(readonly reason: TorrentFallbackReason, message: string) { super(message) }
}

type QbtTorrent = {
  hash: string
  name: string
  progress: number
  amount_left: number
  num_seeds?: number
  state: string
  save_path: string
  content_path: string
}
type QbtFile = { name: string, size: number, progress: number }

function qbtBaseUrl() {
  const url = new URL(process.env.INKRAIL_QBITTORRENT_URL || 'http://127.0.0.1:5000')
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('INKRAIL_QBITTORRENT_URL must contain only the qBittorrent origin')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw new Error('qBittorrent must use HTTPS unless it runs on localhost')
  return url.origin
}

const qbtText = async (response: Response) => (await response.text()).trim()
async function qbtArray<T>(response: Response) {
  const value: unknown = await response.json()
  if (!Array.isArray(value)) throw new Error('Expected a list from the torrent client')
  return value as T[]
}

async function qbtRequest<T>(path: string, read: (response: Response) => Promise<T>, init: RequestInit = {}) {
  try {
    return await read(await sendQbtRequest(path, init))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new TorrentUnavailable('torrent-client-unavailable', 'qBittorrent unavailable: ' + message)
  }
}

async function sendQbtRequest(path: string, init: RequestInit) {
  const base = qbtBaseUrl()
  const username = process.env.INKRAIL_QBITTORRENT_USERNAME
  const password = process.env.INKRAIL_QBITTORRENT_PASSWORD
  let cookie = ''
  if (username || password) {
    if (!username || !password) throw new Error('Set both qBittorrent username and password')
    const login = await fetch(`${base}/api/v2/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', referer: `${base}/` },
      body: new URLSearchParams({ username, password }),
      signal: init.signal || AbortSignal.timeout(10_000)
    })
    if (!login.ok || (await login.text()).trim() !== 'Ok.') throw new Error('qBittorrent authentication failed')
    cookie = login.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  }
  const headers = new Headers(init.headers)
  headers.set('referer', `${base}/`)
  if (cookie) headers.set('cookie', cookie)
  const response = await fetch(`${base}${path}`, { ...init, headers, signal: init.signal || AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`qBittorrent request failed (HTTP ${response.status})`)
  return response
}

function bencodeValueEnd(bytes: Buffer, start: number): number {
  const marker = bytes[start]
  if (marker === 0x69) {
    const end = bytes.indexOf(0x65, start + 1)
    if (end < 0 || !/^-?\d+$/.test(bytes.toString('ascii', start + 1, end))) throw new Error('Invalid torrent integer')
    return end + 1
  }
  if (marker === 0x6c || marker === 0x64) {
    let cursor = start + 1
    while (bytes[cursor] !== 0x65) {
      if (cursor >= bytes.length) throw new Error('Invalid torrent container')
      cursor = bencodeValueEnd(bytes, cursor)
      if (marker === 0x64) cursor = bencodeValueEnd(bytes, cursor)
    }
    return cursor + 1
  }
  const colon = bytes.indexOf(0x3a, start)
  if (colon < 0) throw new Error('Invalid torrent string')
  const length = Number(bytes.toString('ascii', start, colon))
  if (!Number.isSafeInteger(length) || length < 0 || colon + 1 + length > bytes.length) throw new Error('Invalid torrent string length')
  return colon + 1 + length
}

export function torrentInfoHash(bytes: Buffer) {
  if (bytes[0] !== 0x64) throw new Error('Invalid torrent dictionary')
  let cursor = 1
  while (bytes[cursor] !== 0x65) {
    const keyEnd = bencodeValueEnd(bytes, cursor)
    const colon = bytes.indexOf(0x3a, cursor)
    const key = bytes.toString('utf8', colon + 1, keyEnd)
    cursor = keyEnd
    const valueStart = cursor
    cursor = bencodeValueEnd(bytes, cursor)
    if (key === 'info') return createHash('sha1').update(bytes.subarray(valueStart, cursor)).digest('hex')
  }
  throw new Error('Torrent has no info dictionary')
}

async function addTorrent(bytes: Buffer, hash: string, savePath: string) {
  if (await torrentInfo(hash)) return
  const form = new FormData()
  form.set('torrents', new Blob([Uint8Array.from(bytes)], { type: 'application/x-bittorrent' }), `${hash}.torrent`)
  form.set('savepath', savePath)
  form.set('paused', 'false')
  form.set('skip_checking', 'false')
  const result = await qbtRequest('/api/v2/torrents/add', qbtText, { method: 'POST', body: form })
  if (result === 'Ok.') return
  // qBittorrent 5 can report "Fails." after it has already accepted the
  // torrent. Confirm by info hash before treating the request as rejected.
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await torrentInfo(hash)) return
    await new Promise(resolveDelay => setTimeout(resolveDelay, 250))
  }
  throw new TorrentUnavailable('no-torrent', `qBittorrent rejected the torrent${result ? ` (${result.slice(0, 80)})` : ''}`)
}

async function torrentInfo(hash: string) {
  const torrents = await qbtRequest(`/api/v2/torrents/info?hashes=${encodeURIComponent(hash)}`, qbtArray<QbtTorrent>)
  return torrents.find(item => item.hash.toLowerCase() === hash.toLowerCase()) || null
}

async function waitForTorrent(jobId: string, hash: string, canFallback: boolean) {
  let missingChecks = 0
  let stalledSince = 0
  while (true) {
    await checkCancellation(jobId)
    const info = await torrentInfo(hash)
    if (!info) {
      if (++missingChecks >= 15) throw new TorrentUnavailable('torrent-client-unavailable', 'qBittorrent did not register the selected torrent')
    } else {
      missingChecks = 0
      const progress = Math.max(0, Math.min(1000, Math.floor(info.progress * 1000)))
      await prisma.scrapeJob.update({ where: { id: jobId }, data: { progress, total: 1000 } })
      if (info.progress >= 1 || info.amount_left === 0) return info
      // The listing's seed count can outlive the swarm. Give peers time to
      // connect and never switch away from a partially downloaded torrent.
      if (canFallback && info.state === 'stalledDL' && info.num_seeds === 0 && info.progress === 0) {
        stalledSince ||= Date.now()
        if (Date.now() - stalledSince >= 120_000) throw new TorrentUnavailable('torrent-stalled', 'No seeds or progress for two minutes')
      } else stalledSince = 0
      if (['error', 'missingFiles', 'unknown'].includes(info.state)) throw new Error(`qBittorrent stopped in state ${info.state}`)
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 2000))
  }
}

function safeTorrentFile(savePath: string, name: string) {
  if (!name || /[\n\0]/.test(name)) throw new Error('Torrent contains an invalid file name')
  const path = resolve(savePath, name)
  const inside = relative(resolve(savePath), path)
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error('Torrent file escaped its download directory')
  return path
}

async function indexTorrent(jobId: string, info: QbtTorrent, novel: Awaited<ReturnType<typeof prisma.novel.findUniqueOrThrow>>) {
  const listing = await qbtRequest(`/api/v2/torrents/files?hash=${encodeURIComponent(info.hash)}`, qbtArray<QbtFile>)
  const files = listing.filter(file => file.progress >= 1)
  const entries: Array<{ sourcePageId: string, sourceUrl: string, imagePath: string }> = []
  const fileRoot = new URL('/torrent-files/', novel.sourceUrl).href
  const permanentRoot = resolve(dataRoot(), 'torrents', info.hash.toLowerCase())
  await mkdir(permanentRoot, { recursive: true })
  for (const file of files.sort((a, b) => naturalOrder(a.name, b.name))) {
    if (entries.length % 16 === 0) await checkCancellation(jobId)
    const sourcePath = safeTorrentFile(info.save_path, file.name)
    if (!await stat(sourcePath).then(value => value.isFile(), () => false)) throw new Error(`Downloaded torrent file is missing: ${file.name}`)
    if (imageEntry(file.name)) {
      entries.push({ sourcePageId: file.name, sourceUrl: `${fileRoot}${file.name.split('/').map(encodeURIComponent).join('/')}`, imagePath: sourcePath })
    } else if (archivePattern.test(file.name)) {
      const archivePath = safeTorrentFile(permanentRoot, file.name)
      await mkdir(resolve(archivePath, '..'), { recursive: true })
      if (resolve(sourcePath).toLowerCase() !== resolve(archivePath).toLowerCase()) await copyFile(sourcePath, archivePath)
      for (const archived of await listArchiveImages(archivePath)) entries.push({
        sourcePageId: `${file.name}::${archived.name}`,
        sourceUrl: `${fileRoot}${file.name.split('/').map(encodeURIComponent).join('/')}#${encodeURIComponent(archived.name)}`,
        imagePath: archiveImagePath(archivePath, archived.name)
      })
    }
  }
  if (!entries.length) throw new Error('The completed torrent contains no supported images or image archives')
  entries.sort((a, b) => naturalOrder(a.sourcePageId, b.sourcePageId))
  const records: Array<{ novelId: string, sourcePageId: string, sourceUrl: string, position: number, imagePath: string, downloadStatus: string, downloadedAt: Date }> = []
  for (const [index, entry] of entries.entries()) {
    if (index % 16 === 0) await checkCancellation(jobId)
    let imagePath = entry.imagePath
    if (!imagePath.startsWith('archive:')) {
      const page = { position: index + 1, sourceUrl: entry.sourceUrl }
      imagePath = mangaPagePath(novel, page as any)
      await mkdir(resolve(imagePath, '..'), { recursive: true })
      if (resolve(entry.imagePath).toLowerCase() !== resolve(imagePath).toLowerCase()) await copyFile(entry.imagePath, imagePath)
    }
    const galleryId = novel.sourceNovelId.match(/^\d+/)?.[0] || novel.sourceNovelId
    records.push({ novelId: novel.id, sourcePageId: `${galleryId}-${index + 1}`, sourceUrl: entry.sourceUrl, position: index + 1, imagePath, downloadStatus: 'COMPLETED', downloadedAt: new Date() })
  }
  await prisma.$transaction(async tx => {
    await tx.mangaPage.deleteMany({ where: { novelId: novel.id } })
    await tx.mangaPage.createMany({ data: records })
    await tx.novel.update({ where: { id: novel.id }, data: { coverPath: novel.coverPath || records[0]!.imagePath, wordCountLabel: `${records.length} pages`, sourceStatus: 'COMPLETED', lastScrapedAt: new Date() } })
    await tx.scrapeJob.update({ where: { id: jobId, status:'RUNNING' }, data: { progress: records.length, total: records.length, status: 'COMPLETED', completedAt: new Date(), error: null } })
  }, { timeout: 60_000 })
}

export async function queueTorrentDownload(novelId: string, source: string, sourceNovelId: string) {
  // A gallery can switch queues between taps. Look up and reserve the title
  // under the same transaction, including direct downloads awaiting access.
  return prisma.$transaction(async tx => {
    const type = { in: ['DOWNLOAD_TORRENT', 'DOWNLOAD_MANGA'] }
    const existing = await tx.scrapeJob.findFirst({ where: { novelId, type, status: { in: ['PENDING', 'RUNNING', 'WAITING_FOR_ACCESS', 'PAUSED', 'CANCEL_REQUESTED'] } } })
    if (existing) return existing
    return tx.scrapeJob.create({ data: { novelId, type: 'DOWNLOAD_TORRENT', payload: JSON.stringify({ source, sourceNovelId }), total: 1000 } })
  })
}

const payloadSchema = z.object({
  source: z.string(), sourceNovelId: z.string(), torrent: z.object({ seeds: z.number() }).optional()
})

async function selectTorrent(payload: z.infer<typeof payloadSchema>, canFallback: boolean) {
  const { source, sourceNovelId: id } = payload
  if (!canFallback) return torrentSchema.parse(await invokeSource(source, 'torrent', { id }))

  // Probe the client before spending a source request on an unused torrent.
  // The source owns selection, including whether to retry a saved selection.
  const version = await qbtRequest('/api/v2/app/version', qbtText, { signal: AbortSignal.timeout(3500) })
  if (!/^v?\d+\.\d+/.test(version)) {
    throw new TorrentUnavailable('torrent-client-unavailable', 'Unexpected qBittorrent response')
  }
  const selected = await invokeSource(source, 'torrent', { id, allowImageFallback: true, previousSeeds: payload.torrent?.seeds })
  if (selected?.fallback === 'pages') {
    const reason = z.enum(['zero-seeds', 'no-torrent']).parse(selected.reason)
    throw new TorrentUnavailable(reason, 'Source selected gallery images')
  }
  return torrentSchema.parse(selected)
}

export async function processTorrentDownloadJob(jobId: string, manifest: { capabilities?: string[] } = {}) {
  const job = await beginJob(jobId)
  if (!job) return
  const canFallback = supportsTorrentFallback(manifest)
  try {
    if (!job.novelId || !job.payload) throw new Error('Torrent download job is incomplete')
    const payload = payloadSchema.parse(JSON.parse(job.payload))
    const novel = await prisma.novel.findUniqueOrThrow({ where: { id: job.novelId } })
    if (payload.source !== novel.sourceSite || payload.sourceNovelId !== novel.sourceNovelId) throw new Error('Torrent job does not match its source')
    const selected = await selectTorrent(payload, canFallback)
    const bytes = Buffer.from(selected.base64, 'base64')
    if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('Selected torrent file is invalid or exceeds 10 MiB')
    const hash = torrentInfoHash(bytes)
    const savePath = resolve(dataRoot(), 'torrents', hash)
    await mkdir(savePath, { recursive: true })
    await checkCancellation(jobId)
    await addTorrent(bytes, hash, savePath)
    await prisma.scrapeJob.update({ where: { id: jobId }, data: { payload: JSON.stringify({ ...payload, torrent: { hash, name: selected.name, seeds: selected.seeds, sourceUrl: selected.sourceUrl } }) } })
    await indexTorrent(jobId, await waitForTorrent(jobId, hash, canFallback), novel)
  } catch (error) {
    if (await finishCancellation(jobId)) return
    if (canFallback && error instanceof TorrentUnavailable) {
      await prisma.scrapeJob.updateMany({
        where: { id: jobId, type: 'DOWNLOAD_TORRENT', status: 'RUNNING' },
        data: galleryImageJob(error.reason)
      })
      return
    }
    await prisma.scrapeJob.updateMany({ where: { id: jobId, status:'RUNNING' }, data: jobFailure(error) })
    throw error
  }
}
