import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import prisma from '../lib/prisma'
import { existsSync } from 'node:fs'
import { setupDb, setupPath } from './cloud-setup-state'

export const downloadFolders = ['library', 'archives', 'torrents'] as const

async function completedTorrentHashes() {
  const jobs = await prisma.scrapeJob.findMany({ where: { type: 'DOWNLOAD_TORRENT', status: 'COMPLETED' }, select: { payload: true } })
  const hashes = new Set<string>()
  for (const job of jobs) {
    const hash = JSON.parse(job.payload || '{}').torrent?.hash
    if (typeof hash === 'string') hashes.add(hash.toLowerCase())
  }
  // A restored archive has no downloader jobs on this PC. Its host receipt
  // identifies it without importing job payloads or starting a torrent client.
  if (existsSync(setupPath())) {
    const db = setupDb()
    try { for (const row of db.prepare('SELECT hash FROM torrents').all()) hashes.add(String(row.hash)) }
    finally { db.close() }
  }
  return hashes
}

export async function downloadEntries(root: string, folder: string) {
  const entries = await readdir(resolve(root, folder), { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const completed = folder === 'torrents' && entries.length ? await completedTorrentHashes() : null
  return entries.filter(entry => entry.isDirectory()
    ? folder !== 'archives' && entry.name !== '.unwanted' && (!completed || completed.has(entry.name.toLowerCase()))
    : entry.isFile() && !/\.(tmp|part|part\.etag|!qB|removing-[\da-f-]{36})$/i.test(entry.name))
}

export async function* downloadFiles(root: string, folder: string): AsyncGenerator<string> {
  for (const entry of await downloadEntries(root, folder)) {
    const path = folder + '/' + entry.name
    if (entry.isDirectory()) yield* downloadFiles(root, path)
    else yield path
  }
}

export async function fingerprint(path: string) {
  const info = await stat(path, { bigint: true })
  return `${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}

// Windows can give two same-length writes the same timestamps within a
// clock tick. Mark recent writes with a content proof. Once the timestamp
// settles, the next read rechecks the digest once and saves the usual stamp.
export async function uploadStamp(path: string) {
  const stamp = await fingerprint(path)
  const [, modified, changed] = stamp.split(':')
  const latest = Math.max(Number(modified), Number(changed)) / 1e6
  return Math.abs(Date.now() - latest) <= 250 ? stamp + ':' + await sha256(path) : stamp
}

export async function stillMatches(path: string, stamp: string) {
  const current = await fingerprint(path)
  if (stamp === current) return true
  return stamp.startsWith(current + ':') && await sha256(path) === stamp.slice(current.length + 1)
}

export async function sha256(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
