import { createHash } from 'node:crypto'
import { readdir, rm, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createError } from 'h3'
import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { buildEpub } from './epub'
import { dataRoot, writeAtomic } from './storage'

type Phase = 'missing' | 'incomplete' | 'queued' | 'building' | 'finishing' | 'ready' | 'failed'
type Status = {
  slug: string
  phase: Phase
  done: number
  total: number
  bytes?: number
  downloading?: boolean
  message?: string
}
type Export = { status: Status; file?: string; pending?: Promise<void> }
type Snapshot = {
  id: string
  slug: string
  title: string
  targetLanguage: string
  total: bigint
  ready: bigint
  chapterVersion: string | null
  translations: bigint
  translationVersion: string | null
  downloading: bigint
}

// A save, status check and direct download all join the same job. Only one
// book is compressed at a time, even if a browser reopens a whole shelf.
const active = new Map<string, Export>()
const failures = new Map<string, Status>()
let tail = Promise.resolve()
const cacheDirectory = () => resolve(dataRoot(), 'cache', 'epubs')
const maxAge = 7 * 24 * 60 * 60 * 1000
let nextSweep = 0

async function pruneCache() {
  if (Date.now() < nextSweep) return
  nextSweep = Date.now() + 3600_000
  const dir = cacheDirectory()
  const cutoff = Date.now() - maxAge
  for (const name of await readdir(dir)) {
    if (!/^[a-f0-9]{64}\.epub(?:\.\d+\.\d+\.tmp)?$/.test(name)) continue
    const file = resolve(dir, name)
    if (!active.has(file) && (await stat(file)).mtimeMs < cutoff)
      await rm(file, { force: true })
  }
}

// Reading progress and unrelated changes to the library don't invalidate an
// export. Check only its title, chapters and eligible target translations.
async function snapshots(slugs: string[]) {
  const rows = await prisma.$queryRaw<Snapshot[]>(Prisma.sql`
    SELECT n.id, n.slug, COALESCE(NULLIF(n.titleTranslated, ''), n.titleOriginal) AS title, n.targetLanguage,
      COUNT(c.id) AS total,
      SUM(CASE WHEN c.scrapeStatus = 'COMPLETED' AND LENGTH(c.sourcePath) > 0 THEN 1 ELSE 0 END) AS ready,
      CAST(MAX(c.updatedAt) AS TEXT) AS chapterVersion,
      COUNT(t.id) AS translations, CAST(MAX(t.updatedAt) AS TEXT) AS translationVersion,
      EXISTS(SELECT 1 FROM ScrapeJob j WHERE j.novelId = n.id AND j.type = 'SCRAPE_CHAPTERS'
        AND j.status IN ('PENDING', 'RUNNING')) AS downloading
    FROM Novel n LEFT JOIN Chapter c ON c.novelId = n.id
    LEFT JOIN Translation t ON t.chapterId = c.id AND t.targetLanguage = n.targetLanguage
      AND t.status IN ('APPROVED', 'TRANSLATED', 'NEEDS_REVIEW') AND LENGTH(t.outputPath) > 0
    WHERE n.mediaType = 'NOVEL' AND n.slug IN (${Prisma.join(slugs)})
    GROUP BY n.id`)
  return new Map(rows.map(row => [row.slug, row]))
}

function cacheFile(row: Snapshot) {
  const revision = JSON.stringify(['epub-v1', row.id, row.slug, row.title, row.targetLanguage,
    Number(row.total), row.chapterVersion, Number(row.translations), row.translationVersion])
  return resolve(cacheDirectory(), createHash('sha256').update(revision).digest('hex') + '.epub')
}

function enqueue(row: Snapshot, file: string): Export {
  const job: Export = { file, status: { slug: row.slug, phase: 'queued', done: 0, total: Number(row.total) } }
  active.set(file, job)
  job.pending = tail = tail.then(async () => {
    try {
      job.status.phase = 'building'
      const data = await buildEpub(row.slug, (done, total) => {
        job.status = { slug: row.slug, phase: done === total ? 'finishing' : 'building', done, total }
      })
      // Never make a partly written ZIP available for download.
      await writeAtomic(file, data)
      job.status = { ...job.status, phase: 'ready', bytes: data.length }
      await pruneCache().catch(() => {})
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const message = code === 'ENOENT' || (error as { statusCode?: number }).statusCode === 409
        ? 'Chapter text missing. Check the novel downloads.'
        : code === 'ENOSPC' ? 'Free up space on the server.' : 'Couldn’t build EPUB.'
      job.status = { ...job.status, phase: 'failed', message }
      // A polling browser must not repeatedly retry a broken book.
      if (failures.size >= 100) failures.delete(failures.keys().next().value!)
      failures.set(file, job.status)
    } finally {
      active.delete(file)
    }
  })
  return job
}

// When Save offline is pressed during a chapter download, finish the export
// even if the user leaves. Stop watching as soon as the worker stops.
const waiting = new Set<string>()
let wake: NodeJS.Timeout | undefined
function watchDownload(slug: string) {
  waiting.add(slug)
  if (wake) return
  wake = setTimeout(async () => {
    wake = undefined
    const slugs = [...waiting]
    waiting.clear()
    for (let i = 0; i < slugs.length; i += 40)
      await ensureEpubs(slugs.slice(i, i + 40)).catch(() => {})
  }, 5000)
  wake.unref()
}

async function ensureOne(slug: string, row: Snapshot | undefined, retry: boolean): Promise<Export> {
  if (!row) return { status: { slug, phase: 'missing', done: 0, total: 0 } }
  const done = Number(row.ready), total = Number(row.total)
  if (!total || done !== total) {
    if (row.downloading) watchDownload(slug)
    return { status: { slug, phase: 'incomplete', done, total, downloading: Boolean(row.downloading) } }
  }
  waiting.delete(slug)
  const file = cacheFile(row)
  const running = active.get(file)
  if (running) return running
  const failed = failures.get(file)
  if (failed && !retry) return { status: failed }
  failures.delete(file)
  const cached = await stat(file).catch(() => null)
  if (cached && cached.size && Date.now() - cached.mtimeMs < maxAge)
    return { file, status: { slug, phase: 'ready', done, total, bytes: cached.size } }
  // Another request may have started a job during the stat.
  return active.get(file) || enqueue(row, file)
}

export async function ensureEpubs(slugs: string[], retry = false) {
  const rows = await snapshots(slugs)
  return Promise.all(slugs.map(slug => ensureOne(slug, rows.get(slug), retry)))
}

export async function epubFile(slug: string) {
  const [job] = await ensureEpubs([slug], true)
  if (job.pending) await job.pending
  const { phase, done, total, bytes, message } = job.status
  if (phase === 'missing') throw createError({ statusCode: 404, statusMessage: 'Novel not found' })
  if (phase === 'incomplete') throw createError({ statusCode: 409,
    statusMessage: 'Novel download incomplete', data: { ready: done, total } })
  if (phase !== 'ready' || !job.file || !bytes) throw createError({ statusCode: 409, statusMessage: 'EPUB unavailable', message })
  return { file: job.file, bytes }
}
