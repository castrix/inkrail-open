import { finishCancellation, recoverCancellations } from '../server/services/job-cancellation'
import { agentWaiting, jobFailure } from '../server/services/job-error'
import prisma from '../server/lib/prisma'
import { downloadWorkerScope, workerJobTypes } from '../shared/utils/download-workers'
import { codexWorker } from '../server/services/codex-app-server'
import { cliWorkers } from '../server/services/ai/cli-worker'
import { nextDictionaryReadyJob } from '../server/services/dictionary-queue'
import { freemem } from 'node:os'

let stopping = false
const requestedType = process.argv.find(value => value.startsWith('--type='))?.split('=')[1]
const requestedSource = process.argv.find(value => value.startsWith('--source='))?.split('=')[1]
if (requestedSource && requestedType !== 'scrape') throw new Error('--source requires --type=scrape')
const sourceScope = requestedSource ? downloadWorkerScope(requestedSource) : {}
const jobTypes = workerJobTypes(requestedType)
process.on('SIGINT', () => { stopping = true })
process.on('SIGTERM', () => { stopping = true })
if (process.send) {
  process.on('disconnect', () => { stopping = true })
  process.on('message', (message: any) => { if (message?.type === 'drain') stopping = true })
}
let busy = false
function reportState() {
  if (process.connected && process.send) process.send({ type: 'worker-state', busy, rss: process.memoryUsage.rss() }, () => {})
}

async function recoverStaleJobs() {
  const staleBefore = new Date(Date.now() - 45_000)
  await recoverCancellations({ ...(jobTypes ? { type:{in:jobTypes} } : {}), ...sourceScope }, staleBefore)
  await prisma.scrapeJob.updateMany({ where: { status: 'RUNNING', updatedAt: { lt: staleBefore }, ...(jobTypes ? { type: { in: jobTypes } } : {}), ...sourceScope }, data: { status: 'PENDING', error: 'Recovered after an interrupted worker.' } })
}

async function main() {
  // Each dedicated process keeps only its queue and database driver resident
  // until work arrives. Under memory pressure Codex also starts on first use.
  const agents = !requestedType || requestedType === 'translation' || requestedType === 'image'
    ? await import('../server/services/ai/state') : null
  if (agents && freemem() >= 2 * 1024 ** 3 && agents.routerState().providers.find(p =>
    agents.available(p, requestedType === 'image' ? 'image' : 'text'))?.id === 'codex') {
    await codexWorker.start()
      .then(() => console.log(`[worker] Persistent Codex app-server ready (PID ${codexWorker.pid})`))
      .catch(error => console.error('[worker] Codex warmup failed; next job will retry:', error))
  }
  await recoverStaleJobs()
  reportState()
  if (process.send) setInterval(reportState, 5000).unref()
  let lastRecovery = Date.now()
  while (!stopping) {
    if (Date.now() - lastRecovery >= 15_000) {
      await recoverStaleJobs()
      lastRecovery = Date.now()
    }
    if (stopping) break
    const download = requestedType === 'novel' || requestedType === 'manga' || requestedType === 'torrent'
    const scope = { ...(jobTypes ? { type: { in: jobTypes } } : {}), ...sourceScope }
    // Different titles may download concurrently. Never have two jobs writing
    // the same title's chapter/page files, including on a simultaneous claim.
    const available = download ? {
      OR: [
        { novelId: null },
        { novel: { is: { scrapeJobs: { none: { status: { in: ['RUNNING', 'CANCEL_REQUESTED'] }, type: { in: ['SCRAPE_CHAPTERS', 'DOWNLOAD_MANGA', 'DOWNLOAD_TORRENT'] } } } } } }
      ]
    } : {}
    // An exhausted provider must not fail every queued chapter while cooling
    // down. A text-only route can still handle character skin detection.
    const excluded = agents ? agents.blockedAgentJobs() : []
    const candidate = await nextDictionaryReadyJob({ AND: [scope, available, ...(excluded.length ? [{ type: { notIn: excluded } }] : [])] })
    if (!candidate) {
      await new Promise(resolve => setTimeout(resolve, 1500))
      continue
    }
    if (stopping) break
    const claimed = await prisma.scrapeJob.updateMany({ where: { id: candidate.id, type: candidate.type, status: 'PENDING', ...available }, data: { status: 'RUNNING', startedAt: new Date() } })
    if (!claimed.count) continue
    busy = true
    reportState()
    const job = candidate
    const jobStartedAt = performance.now()
    const heartbeat = setInterval(() => {
      void prisma.scrapeJob.updateMany({ where: { id: job.id, status: { in: ['RUNNING', 'CANCEL_REQUESTED'] } }, data: { updatedAt: new Date() } }).catch(() => undefined)
    }, 5000)
    try {
      let manifest
      if (['SCRAPE_CHAPTERS', 'DOWNLOAD_MANGA', 'DOWNLOAD_TORRENT'].includes(job.type) && job.novelId) {
        const novel = await prisma.novel.findUniqueOrThrow({ where: { id: job.novelId }, select: { sourceSite: true } })
        const { sourceManifest } = await import('../server/services/extensions')
        manifest = await sourceManifest(novel.sourceSite)
      }
      if (job.type === 'SCRAPE_CHAPTERS') await (await import('../server/services/scraper')).processScrapeJob(job.id)
      else if (job.type === 'DOWNLOAD_MANGA' && manifest?.mediaType === 'REELS') await (await import('../server/services/reel-download')).processReelDownloadJob(job.id)
      else if (job.type === 'DOWNLOAD_MANGA') await (await import('../server/services/scraper')).processMangaDownloadJob(job.id)
      else if (job.type === 'DOWNLOAD_TORRENT') await (await import('../server/services/torrent-download')).processTorrentDownloadJob(job.id, manifest)
      else if (job.type === 'DOWNLOAD_ARCHIVE') await (await import('../server/services/archive-download')).processArchiveDownloadJob(job.id)
      else if (job.type === 'TRANSLATE_METADATA') await (await import('../server/services/translate-novel-metadata')).processMetadataJob(job.id)
      else if (job.type === 'TRANSLATE_CHAPTER') await (await import('../server/services/translation')).processTranslationJob(job.id)
      else if (job.type === 'REPAIR_TRANSLATION') await (await import('../server/services/translation')).processTranslationRepairJob(job.id)
      else if (job.type === 'EXTRACT_ENTITIES') await (await import('../server/services/encyclopedia')).processEncyclopediaJob(job.id)
      else if (job.type === 'RECONCILE_DICTIONARY') await (await import('../server/services/encyclopedia')).processDictionaryReconcileJob(job.id)
      else if (job.type === 'GENERATE_CHARACTER_IMAGE') await (await import('../server/services/character-visuals')).processCharacterImageJob(job.id)
      else if (job.type === 'DETECT_CHARACTER_SKINS') await (await import('../server/services/character-visuals')).processCharacterSkinDetectionJob(job.id)
      else await prisma.scrapeJob.update({ where: { id: job.id }, data: { status: 'FAILED', error: `Unknown job type: ${job.type}` } })
    } catch (error) {
      if (await finishCancellation(job.id)) continue
      await prisma.scrapeJob.updateMany({
        where: { id: job.id, status: 'RUNNING' },
        data: jobFailure(error)
      })
      if (!agentWaiting(error)) console.error(`[worker] ${job.type} ${job.id}:`, error)
    } finally {
      clearInterval(heartbeat)
      busy = false
      reportState()
      const durationMs = Math.round(performance.now() - jobStartedAt)
      let finalJob = await prisma.scrapeJob.findUnique({ where: { id: job.id }, select: { status: true } }).catch(() => null)
      // Covers a cancel that arrived while importing a handler or handling a failure.
      if (finalJob?.status === 'CANCEL_REQUESTED' && await finishCancellation(job.id)) finalJob.status = 'CANCELED'
      console.log('[worker timing]', JSON.stringify({ timestamp: new Date().toISOString(), jobId: job.id, type: job.type, status: finalJob?.status || 'UNKNOWN', durationMs, durationSeconds: Number((durationMs / 1000).toFixed(3)), workerPid: process.pid }))
    }
  }
  await prisma.$disconnect()
  if (!process.env.INKRAIL_CORE_URL) (await import('../server/services/extensions')).extensionManager().close()
  codexWorker.close()
  cliWorkers.close()
}

main().catch(async error => {
  console.error(error)
  codexWorker.close()
  cliWorkers.close()
  await prisma.$disconnect()
  process.exitCode = 1
}).finally(() => { if (process.connected) process.disconnect() })
