import { createHash, randomUUID } from 'node:crypto'
import { afterCloudSync, enrollBackup } from './cloud-setup-state'
import { openAsBlob } from 'node:fs'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { extname, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { rasterContentType } from '../../shared/utils/raster-format'
import { readerMedia } from '../../shared/utils/reader-media'
import { dataRoot } from './storage'
import { downloadFiles, downloadFolders, stillMatches, uploadStamp } from './download-inventory'
import { archiveBackupExcluded, archiveBackupPaths } from './archive-backup-policy'
import { type R2Client, r2Client, R2Error } from './r2-client'
import { r2ObjectKey } from './r2-key'
export { R2_PREFIX, r2ObjectKey } from './r2-key'
import { r2Database, r2Issue } from './r2-state'
import { blobDigest, multipartDigests, MULTIPART_THRESHOLD, PART_BYTES } from './r2-multipart'
import { fileRanges } from './file-ranges'

const INTERVAL = 10 * 60_000
const RETRY = 2 * 60_000
const LEASE = 120_000
const LARGE = 8 * 1024 * 1024

export function r2Mime(path: string, header: Uint8Array) {
  const other: Record<string, string> = {
    '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json',
    '.zip': 'application/zip', '.cbz': 'application/zip', '.epub': 'application/epub+zip'
  }
  if (header[0] === 0x50 && header[1] === 0x4b && extname(path) === '.archive') return 'application/zip'
  return rasterContentType(header, readerMedia(path)?.contentType || other[extname(path).toLowerCase()] || 'application/octet-stream')
}

async function payload(path: string, size: number) {
  if (size > 10_000 * PART_BYTES) throw new R2Error('invalid')
  if (size < LARGE) {
    const bytes = await readFile(path)
    return { body: new Blob([bytes]), md5: createHash('md5').update(bytes).digest('hex'), type: r2Mime(path, bytes), multipart: undefined }
  }
  if (size >= MULTIPART_THRESHOLD) {
    const body = await fileRanges(path, PART_BYTES)
    if (body.size !== size) throw new R2Error('integrity')
    const type = r2Mime(path, await body.read(0, 12))
    const multipart = await multipartDigests(body)
    return { body, md5: multipart.md5, type, multipart }
  }
  const body = await openAsBlob(path)
  const header = new Uint8Array(await body.slice(0, 12).arrayBuffer())
  return { body, md5: await blobDigest(body), type: r2Mime(path, header), multipart: undefined }
}

type Entry = { path: string, stamp: string, size: number, md5?: string, mime?: string }
export async function runR2Sync(client?: R2Client, concurrency = 16) {
  const managed = !client
  client ||= await r2Client()
  const target = client.identity
  const db = await r2Database()
  const owner = randomUUID()
  const now = Date.now()
  const counts = { total: 0, totalBytes: 0, ready: 0, readyBytes: 0, sent: 0, sentBytes: 0, failed: 0 }
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let phase = 'scanning', error = '', stopped = false, claimed = false
  try {
    const claim = db.prepare(`UPDATE sync SET owner=?,lease=?,started=?,phase=?,error='',failed=0,sent=0,sentBytes=0
      WHERE target=? AND enabled=1 AND lease<=? AND next<=?`)
    if (!claim.run(owner, now + LEASE, now, phase, target, now, now).changes) return
    claimed = true
    if (managed && !await enrollBackup('r2', target, !!db.prepare('SELECT 1 FROM copies WHERE target=? LIMIT 1').get(target))) {
      db.prepare("UPDATE sync SET enabled=0,error='setup' WHERE target=?").run(target)
      return
    }
    const current = db.prepare('SELECT 1 FROM sync WHERE target=? AND owner=? AND enabled=1')
    const valid = () => !stopped && Boolean(current.get(target, owner))
    const renew = db.prepare('UPDATE sync SET lease=? WHERE target=? AND owner=?')
    const progress = db.prepare(`UPDATE sync SET phase=?,total=?,totalBytes=?,ready=?,readyBytes=?,sent=?,sentBytes=?,failed=?,error=?
      WHERE target=? AND owner=?`)
    function report() {
      progress.run(phase, counts.total, counts.totalBytes, counts.ready, counts.readyBytes, counts.sent, counts.sentBytes, counts.failed, error, target, owner)
    }
    heartbeat = setInterval(() => {
      try {
        if (!renew.run(Date.now() + LEASE, target, owner).changes) stopped = true
        if (phase === 'uploading') report()
      } catch { stopped = true; error = 'local' }
    }, 1500)
    const root = dataRoot()
    const realRoot = await realpath(root)
    const previous = db.prepare('SELECT stamp,md5,mime FROM copies WHERE target=? AND path=?')
    const owned = db.prepare('SELECT 1 FROM sync WHERE target=? AND owner=?')
    const invalidate = db.prepare('DELETE FROM copies WHERE target=? AND path=?')
    const save = db.prepare('INSERT OR REPLACE INTO copies(target,path,stamp,bytes,md5,mime) VALUES(?,?,?,?,?,?)')
    const queue: Entry[] = []
    const large: Entry[] = []
    const archives: Entry[] = []
    function fail(cause: unknown) {
      counts.failed++
      const issue = r2Issue(cause)
      error ||= issue
      if (['config', 'denied', 'rate'].includes(issue) || (issue === 'unavailable' && counts.failed >= 4)) {
        stopped = true
        error = issue
      }
    }
    async function check(path: string) {
      try {
        r2ObjectKey(path)
        const stamp = await uploadStamp(resolve(root, path))
        const size = Number(stamp.split(':')[0])
        counts.totalBytes += size
        const old = previous.get(target, path)
        if (old?.stamp === stamp) { counts.ready++; counts.readyBytes += size; return }
        const file = { path, stamp, size, md5: old && String(old.md5), mime: old && String(old.mime) }
        if (size >= 64 * 1024 * 1024) archives.push(file)
        else if (size >= LARGE) large.push(file)
        else queue.push(file)
      } catch (cause) { fail(cause) }
    }
    const offline = archiveBackupPaths()
    let batch: Promise<void>[] = []
    for (const dir of downloadFolders) {
      const folder = await lstat(resolve(root, dir)).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e
      })
      if (!folder) continue
      if (!folder.isDirectory() || folder.isSymbolicLink()) throw new R2Error('invalid')
      for await (const path of downloadFiles(root, dir)) {
        if (offline.has(path) || path.split('/').some(part => part.startsWith('.'))) continue
        counts.total++
        batch.push(check(path))
        if (batch.length === 32) {
          await Promise.all(batch)
          batch = []
          if (!valid()) return
        }
      }
    }
    await Promise.all(batch)
    phase = 'uploading'
    report()
    async function transfer(file: Entry) {
      if (archiveBackupExcluded(file.path)) return
      const local = resolve(root, file.path)
      if (relative(realRoot, await realpath(local)).split(sep).join('/') !== file.path) throw new R2Error('invalid')
      const { body, md5, type, multipart } = await payload(local, file.size)
      if (body.size !== file.size) throw new R2Error('integrity')
      if (file.md5 !== md5 || file.mime !== type) {
        if (!valid()) return
        // A PUT can succeed remotely even if its response never arrives.
        // Retire the earlier receipt before replacing the object.
        if (file.md5) invalidate.run(target, file.path)
        for (let attempt = 0; ; attempt++) {
          if (!valid() || archiveBackupExcluded(file.path)) return
          try {
            if (multipart) await client!.putMultipart(r2ObjectKey(file.path), body, type, multipart)
            else await client!.put(r2ObjectKey(file.path), body, type, md5)
            break
          } catch (cause) {
            if (multipart || attempt >= 3 || !(cause instanceof R2Error) || !['unavailable', 'rate', 'integrity'].includes(cause.code)) throw cause
            await delay(1200 * 2 ** attempt + Math.random() * 500)
          }
        }
        counts.sent++
        counts.sentBytes += body.size
      }
      if (!await stillMatches(local, file.stamp)) throw new R2Error('integrity')
      // A successful PUT has a matching ETag and the local file hasn't changed.
      // Leave other receipts intact when paused or another file fails.
      if (owned.get(target, owner)) {
        save.run(target, file.path, file.stamp, file.size, md5, type)
        counts.ready++
        counts.readyBytes += file.size
      }
    }
    async function drain(files: Entry[], slots: number) {
      let index = 0
      await Promise.all(Array.from({ length: Math.min(files.length, slots) }, async () => {
        try {
          while (index < files.length && valid()) {
            const file = files[index++]!
            try { await transfer(file) } catch (cause) {
              fail(cause)
              console.warn('[r2 sync] File deferred', r2Issue(cause), cause instanceof R2Error ? cause.status : 0, file.size)
            }
          }
        } catch (cause) { stopped = true; fail(cause) }
      }))
    }
    const slots = Math.max(1, Math.min(32, Math.floor(concurrency) || 1))
    // Give archives the uplink before opening many short image transfers.
    archives.sort((a, b) => b.size - a.size)
    await drain(archives, Math.min(2, slots))
    await Promise.all([drain(queue, slots), drain(large, Math.min(2, slots))])
    report()
    if (valid() && !error && counts.ready === counts.total) {
      db.prepare('UPDATE sync SET finished=?,next=? WHERE target=? AND owner=?').run(Date.now(), Date.now() + INTERVAL, target, owner)
      if (managed) afterCloudSync('r2', target, counts.total, counts.sent)
    }
    return counts
  } catch (cause) {
    error = r2Issue(cause)
    throw new Error('R2 sync: ' + error)
  } finally {
    clearInterval(heartbeat)
    try {
      if (claimed) {
        if (error) db.prepare('UPDATE sync SET next=?,error=? WHERE target=? AND owner=?').run(Date.now() + RETRY, error, target, owner)
        db.prepare("UPDATE sync SET owner='',lease=0,phase='' WHERE target=? AND owner=?").run(target, owner)
      }
    } finally { db.close() }
  }
}

let active: Promise<void> | undefined
export function startR2Sync() {
  if (process.env.INKRAIL_DISABLE_BACKGROUND_JOBS === 'true') return Promise.resolve()
  if (!active) {
    active = runR2Sync(undefined, Number(process.env.INKRAIL_R2_CONCURRENCY) || 16)
      .then(() => {})
      .catch(error => { console.error('[r2 sync]', r2Issue(error)) })
      .finally(() => { active = undefined })
  }
  return active
}
