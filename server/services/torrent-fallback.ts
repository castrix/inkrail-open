import prisma from '../lib/prisma'
import type { TorrentFallbackReason } from '../../extensions/sdk'
import { sourceList } from './extensions'

export function supportsTorrentFallback(manifest: { capabilities?: string[] }) {
  return ['torrent', 'asset', 'torrentFallback'].every(method => manifest.capabilities?.includes(method))
}

// The original row moves queues. The manga worker resolves page IDs after
// claiming the title, so the scheduler never blocks on a remote gallery.
export function galleryImageJob(reason: TorrentFallbackReason) {
  return {
    type: 'DOWNLOAD_MANGA', status: 'PENDING', progress: 0, total: 0,
    startedAt: null, completedAt: null, error: null, payload: JSON.stringify({ torrentFallback: reason })
  }
}

export async function routeUnstaffedTorrents() {
  const where = {
    type: 'DOWNLOAD_TORRENT',
    OR: [
      { status: 'PENDING' },
      { status: 'RUNNING', updatedAt: { lt: new Date(Date.now() - 45_000) } }
    ]
  }
  // Avoid taking a SQLite write lock on every idle scheduler tick.
  if (!await prisma.scrapeJob.findFirst({ where, select: { id: true } })) return
  const sources = (await sourceList()).filter(supportsTorrentFallback).map(source => source.id)
  if (sources.length) await prisma.scrapeJob.updateMany({
    where: { ...where, novel: { is: { sourceSite: { in: sources }, mediaType: 'MANGA' } } },
    data: galleryImageJob('no-torrent-worker')
  })
}
