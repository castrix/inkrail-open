import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { payloadChapterIds } from '../../shared/utils/job-payload'
import prisma from '../lib/prisma'
import { beginJob, withCancellation } from './job-cancellation'
import { reelTransfer } from './reel-source'
import { novelDirectory } from './storage'

const block = 2 * 1024 * 1024
const maxVideo = 1024 * 1024 * 1024

export async function* reelBytes(read: (start: number, end: number) => Promise<any>, signal: AbortSignal) {
  let size = 0
  let offset = 0
  do {
    signal.throwIfAborted()
    const end = size ? Math.min(size - 1, offset + block - 1) : block - 1
    const data = await read(offset, end)
    signal.throwIfAborted()
    if (data?.kind !== 'video' || data.type !== 'video/mp4' || data.start !== offset ||
      !Number.isSafeInteger(data.total) || data.total <= 0 || data.total > maxVideo ||
      (size && data.total !== size) || typeof data.base64 !== 'string' || data.base64.length > 3 * 1024 * 1024) {
      throw new Error('Invalid clip range or size.')
    }
    size = data.total
    const bytes = Buffer.from(data.base64, 'base64')
    if (!bytes.length || bytes.length > Math.min(size, end + 1) - offset ||
      (!offset && bytes.toString('ascii', 4, 8) !== 'ftyp')) throw new Error('Invalid MP4 data.')
    yield bytes
    offset += bytes.length
  } while (offset < size)
}

// The existing media queue owns retries, cancellation and a per-title write lock.
// A reel job selects exactly one indexed clip, never a creator's entire profile.
export async function processReelDownloadJob(id: string) {
  const job = await beginJob(id)
  if (!job) return
  const ids = payloadChapterIds(job.payload)
  if (!job.novelId || ids?.length !== 1) throw new Error('No clip selected.')
  const page = await prisma.mangaPage.findFirstOrThrow({
    where: { id: ids[0], novelId: job.novelId, novel: { mediaType: 'REELS' } }, include: { novel: true }
  })
  const done = { status: 'COMPLETED', progress: 1, total: 1, completedAt: new Date(), error: null }
  if (page.downloadStatus === 'COMPLETED' && page.imagePath) {
    await prisma.scrapeJob.updateMany({ where: { id, status: 'RUNNING' }, data: done })
    return
  }
  const folder = resolve(novelDirectory(page.novel), 'pages')
  const path = resolve(folder, String(page.position).padStart(6, '0') + '.mp4')
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    await mkdir(folder, { recursive: true })
    await prisma.mangaPage.update({ where: { id: page.id }, data: { downloadStatus: 'DOWNLOADING', error: null } })
    await withCancellation(id, async signal => {
      const parts = reelBytes((start, end) => reelTransfer(page.novel.sourceSite, page.sourcePageId, 'hd', start, end, true), signal)
      await pipeline(parts, createWriteStream(temporary, { flags: 'wx' }), { signal })
    })
    await prisma.$transaction(async tx => {
      const completed = await tx.scrapeJob.updateMany({
        where: { id, status: 'RUNNING' }, data: { ...done, completedAt: new Date() }
      })
      if (!completed.count) throw new Error('Clip download canceled.')
      await tx.mangaPage.update({ where: { id: page.id }, data: {
        imagePath: path, downloadStatus: 'COMPLETED', downloadedAt: new Date(), error: null
      } })
      await rename(temporary, path)
    })
  } catch (error) {
    await prisma.mangaPage.updateMany({
      where: { id: page.id, imagePath: null, downloadStatus: 'DOWNLOADING' },
      data: { downloadStatus: 'FAILED', error: error instanceof Error ? error.message : 'Clip unavailable.' }
    })
    throw error
  } finally { await rm(temporary, { force: true }).catch(() => {}) }
}
