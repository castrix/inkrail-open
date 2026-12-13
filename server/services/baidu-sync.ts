import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { posix, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dataRoot } from './storage'
import { baiduClient } from './baidu-client'
import prisma from '../lib/prisma'

export async function baiduDatabase() {
  const dir = resolve(dataRoot(), 'settings')
  await mkdir(dir, { recursive: true })
  const db = new DatabaseSync(resolve(dir, 'baidu-sync.sqlite'))
  db.exec(`
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS schedule (
      id INTEGER PRIMARY KEY, paused INTEGER DEFAULT 0, day TEXT DEFAULT '',
      owner TEXT DEFAULT '', lease INTEGER DEFAULT 0, message TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS initial_backup (
      id INTEGER PRIMARY KEY, pending INTEGER DEFAULT 0, retry_at INTEGER DEFAULT 0,
      total INTEGER DEFAULT 0, checked INTEGER DEFAULT 0
    );
    INSERT OR IGNORE INTO initial_backup(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS delivery (id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0);
    INSERT OR IGNORE INTO delivery(id) VALUES(1);
    INSERT OR IGNORE INTO schedule(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS uploaded (
      account TEXT, path TEXT, stamp TEXT, digest TEXT, PRIMARY KEY(account,path)
    );
  `)
  return db
}

export async function baiduSettings(paused?: boolean, cdn?: boolean) {
  const db = await baiduDatabase()
  try {
    if (paused !== undefined) db.prepare('UPDATE schedule SET paused=? WHERE id=1').run(Number(paused))
    if (cdn !== undefined) db.prepare('UPDATE delivery SET enabled=? WHERE id=1').run(Number(cdn))
    const enabled = db.prepare('SELECT enabled FROM delivery WHERE id=1').get()!.enabled
    const row = db.prepare('SELECT paused, day, message, lease FROM schedule WHERE id=1').get()!
    const initial = db.prepare('SELECT pending,total,checked FROM initial_backup WHERE id=1').get()!
    return { initialPending: Boolean(initial.pending), totalFiles: Number(initial.total), checkedFiles: Number(initial.checked), cdn: Boolean(enabled), paused: Boolean(row.paused), day: String(row.day), message: String(row.message), running: Number(row.lease) > Date.now() }
  } finally { db.close() }
}

async function completedTorrentHashes() {
  const jobs = await prisma.scrapeJob.findMany({ where: { type: 'DOWNLOAD_TORRENT', status: 'COMPLETED' }, select: { payload: true } })
  const hashes = new Set<string>()
  for (const job of jobs) {
    const hash = JSON.parse(job.payload || '{}').torrent?.hash
    if (typeof hash === 'string') hashes.add(hash.toLowerCase())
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
    : entry.isFile() && !/\.(tmp|part|part\.etag|!qB)$/i.test(entry.name))
}

async function* files(root: string, folder: string): AsyncGenerator<string> {
  for (const entry of await downloadEntries(root, folder)) {
    const path = folder + '/' + entry.name
    if (entry.isDirectory()) yield* files(root, path)
    else yield path
  }
}

export async function fingerprint(path: string) {
  const info = await stat(path, { bigint: true })
  return `${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}

export async function sha256(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

export async function runBaiduSync(now = new Date(), client: Pick<ReturnType<typeof baiduClient>, 'account' | 'upload'> & Partial<Pick<ReturnType<typeof baiduClient>, 'uploadGroup'>> = baiduClient(), initialSync = false) {
  const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
  const db = await baiduDatabase()
  const owner = randomUUID()
  const leaseEnd = () => Date.now() + 180_000
  let heartbeat: ReturnType<typeof setInterval> | undefined
  try {
    if (initialSync) db.prepare('UPDATE initial_backup SET pending=1, retry_at=0 WHERE id=1').run()
    const initial = db.prepare('SELECT pending,retry_at FROM initial_backup WHERE id=1').get()!
    const baseline = Boolean(initial.pending)
    if (baseline ? Number(initial.retry_at) > Date.now() : now.getHours() !== 2) return
    const claim = db.prepare('UPDATE schedule SET owner=?, lease=? WHERE id=1 AND paused=0 AND (day<>? OR ?=1) AND lease<?')
    if (!claim.run(owner, leaseEnd(), day, Number(baseline), Date.now()).changes) return
    const renew = db.prepare('UPDATE schedule SET lease=? WHERE id=1 AND owner=?')
    heartbeat = setInterval(() => renew.run(leaseEnd(), owner), 30_000)
    const active = db.prepare('SELECT 1 FROM schedule WHERE id=1 AND owner=? AND paused=0')
    const account = await client.account()
    const previous = db.prepare('SELECT stamp,digest FROM uploaded WHERE account=? AND path=?')
    const save = db.prepare('INSERT OR REPLACE INTO uploaded VALUES(?,?,?,?)')
    const invalidate = db.prepare('DELETE FROM uploaded WHERE account=? AND path=?')
    const root = dataRoot()
    let uploaded = 0, failed = 0
    let firstError = ''
    const roots = ['library', 'archives', 'torrents']
    if (baseline) {
      let count = 0
      for (const folder of roots) for await (const _ of files(root, folder)) count++
      db.prepare('UPDATE initial_backup SET total=?,checked=0 WHERE id=1').run(count)
    }
    type Transfer = { path: string, local: string, stamp: string, digest: string }
    let group: Transfer[] = [], checked = 0
    const progress = db.prepare('UPDATE initial_backup SET checked=? WHERE id=1')
    function failedFile(path: string, error: unknown) {
      failed++
      if (!firstError) firstError = `${path}: ${error instanceof Error ? error.message : 'Upload failed'}`
    }
    async function flush() {
      if (!group.length || !active.get(owner)) return
      const batch = group
      group = []
      const remote = (file: Transfer) => '/inkrail-open/' + file.path
      let error: unknown
      let confirmed: string[] = []
      try {
        if (batch.length === 1 || !client.uploadGroup) await client.upload(batch[0]!.local, remote(batch[0]!))
        else await client.uploadGroup(batch.map(file => file.local), posix.dirname(remote(batch[0]!)))
      } catch (cause: any) { error = cause; confirmed = cause?.completedPaths || [] }
      for (const file of batch) {
        if (error && !confirmed.includes(remote(file))) { failedFile(file.path, error); continue }
        try {
          if (await fingerprint(file.local) !== file.stamp) throw new Error('File changed during upload')
          save.run(account, file.path, file.stamp, file.digest)
          uploaded++
          checked++
        } catch (cause) { failedFile(file.path, cause) }
      }
      if (baseline) progress.run(checked)
    }
    for (const folder of roots) {
      for await (const path of files(root, folder)) {
        if (!active.get(owner)) return
        if (group.length && posix.dirname(path) !== posix.dirname(group[0]!.path)) await flush()
        try {
          const local = resolve(root, path), stamp = await fingerprint(local)
          const old = previous.get(account, path)
          if (old?.stamp === stamp) { checked++; continue }
          const digest = await sha256(local)
          if (!active.get(owner)) return
          if (old?.digest === digest) {
            if (await fingerprint(local) !== stamp) throw new Error('File changed during sync')
            save.run(account, path, stamp, digest)
            checked++
          } else {
            if (old) invalidate.run(account, path)
            group.push({ path, local, stamp, digest })
            if (group.length >= (client.uploadGroup ? 24 : 1)) await flush()
          }
        } catch (error) { failedFile(path, error) }
      }
    }
    await flush()
    if (!active.get(owner)) return
    if (baseline) db.prepare('UPDATE initial_backup SET pending=?, retry_at=?, checked=? WHERE id=1').run(Number(failed > 0), Date.now() + 900_000, checked)
    const message = failed ? `${uploaded} uploaded, ${failed} failed. ${firstError}` : `${uploaded} uploaded.`
    db.prepare('UPDATE schedule SET day=?, message=? WHERE id=1 AND owner=?').run(day, message, owner)
  } catch (error) {
    db.prepare('UPDATE initial_backup SET retry_at=? WHERE id=1 AND pending=1').run(Date.now() + 900_000)
    db.prepare('UPDATE schedule SET day=?, message=? WHERE id=1 AND owner=?').run(day, error instanceof Error ? error.message : 'Sync failed', owner)
    throw error
  } finally {
    clearInterval(heartbeat)
    db.prepare("UPDATE schedule SET owner='', lease=0 WHERE id=1 AND owner=?").run(owner)
    db.close()
  }
}
