import { randomUUID } from 'node:crypto'
import { afterCloudSync, enrollBackup } from './cloud-setup-state'
import { sha } from './cloud-catalog'
import { mkdir } from 'node:fs/promises'
import { posix, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dataRoot } from './storage'
import { baiduClient } from './baidu-client'
import { BaiduError } from './baidu-transport'
import { downloadFiles, downloadFolders, sha256, stillMatches, uploadStamp } from './download-inventory'
import { archiveBackupExcluded, archiveBackupPaths } from './archive-backup-policy'
export { downloadEntries, fingerprint, sha256, stillMatches, uploadStamp } from './download-inventory'

export async function baiduDatabase() {
  const dir = resolve(dataRoot(), 'settings')
  await mkdir(dir, { recursive: true })
  const db = new DatabaseSync(resolve(dir, 'baidu-sync.sqlite'))
  db.exec('PRAGMA busy_timeout=5000')
  const version = () => Number(db.prepare('PRAGMA user_version').get()?.user_version)
  if (version() >= 2) return db
  db.exec(`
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
    INSERT OR IGNORE INTO schedule(id,paused) VALUES(1,1);
    CREATE TABLE IF NOT EXISTS uploaded (
      account TEXT, path TEXT, stamp TEXT, digest TEXT, PRIMARY KEY(account,path)
    );
  `)
  // The original global delivery switch lives here. Retain its value and
  // default existing installations to their previous provider.
  try {
    db.exec('BEGIN IMMEDIATE')
    if (version() < 2) {
      db.exec("ALTER TABLE delivery ADD COLUMN provider TEXT NOT NULL DEFAULT 'baidu'; PRAGMA user_version=2")
    }
    db.exec('COMMIT')
    return db
  } catch (error) { db.close(); throw error }
}

export async function baiduSettings(paused?: boolean, cdn?: boolean, provider?: 'baidu' | 'r2') {
  const db = await baiduDatabase()
  try {
    if (paused !== undefined) db.prepare('UPDATE schedule SET paused=? WHERE id=1').run(Number(paused))
    if (cdn !== undefined || provider) {
      db.prepare('UPDATE delivery SET enabled=coalesce(?,enabled), provider=coalesce(?,provider) WHERE id=1')
        .run(cdn === undefined ? null : Number(cdn), provider || null)
    }
    const row = db.prepare(`SELECT paused, day, message, lease, pending, total, checked, enabled, provider
      FROM schedule JOIN initial_backup USING(id) JOIN delivery USING(id) WHERE id=1`).get()!
    const selected: 'baidu' | 'r2' = row.provider === 'r2' ? 'r2' : 'baidu'
    return { provider: selected, initialPending: Boolean(row.pending), totalFiles: Number(row.total), checkedFiles: Number(row.checked), cdn: Boolean(row.enabled), paused: Boolean(row.paused), day: String(row.day), message: String(row.message), running: Number(row.lease) > Date.now() }
  } finally { db.close() }
}

export async function runBaiduSync(now = new Date(), adapter: Pick<ReturnType<typeof baiduClient>, 'account' | 'upload'> & Partial<Pick<ReturnType<typeof baiduClient>, 'uploadGroup' | 'uploadConcurrency'>> | undefined = undefined, initialSync = false) {
  const client = adapter || baiduClient()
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
    const target = sha('baidu:' + account)
    if (!adapter && !await enrollBackup('baidu', target, !!db.prepare("SELECT 1 FROM uploaded WHERE account=? AND path NOT LIKE 'cdn/%' LIMIT 1").get(account))) {
      db.prepare("UPDATE schedule SET paused=1,message='Set up this backup account first.' WHERE id=1").run()
      return
    }
    const previous = db.prepare('SELECT stamp,digest FROM uploaded WHERE account=? AND path=?')
    const save = db.prepare('INSERT OR REPLACE INTO uploaded VALUES(?,?,?,?)')
    const invalidate = db.prepare('DELETE FROM uploaded WHERE account=? AND path=?')
    const root = dataRoot()
    const offline = archiveBackupPaths()
    let uploaded = 0, failed = 0
    let firstError = ''
    if (baseline) {
      let count = 0
      for (const folder of downloadFolders) for await (const path of downloadFiles(root, folder)) if (!offline.has(path)) count++
      db.prepare('UPDATE initial_backup SET total=?,checked=0 WHERE id=1').run(count)
    }
    type Transfer = { path: string, local: string, stamp: string, digest: string }
    const concurrency = client.uploadConcurrency || 1
    const grouped = concurrency === 1 && !!client.uploadGroup
    const pending = new Set<Promise<void>>()
    let stopped: unknown
    let group: Transfer[] = [], checked = 0
    const progress = db.prepare('UPDATE initial_backup SET checked=? WHERE id=1')
    function failedFile(path: string, error: unknown) {
      // An expired login or a provider limit affects the whole run. Let
      // already-started uploads checkpoint, then defer the rest together.
      if (error instanceof BaiduError && ['account', 'login', 'unavailable', 'remote:-6', 'remote:31045', 'remote:31064', 'remote:429'].includes(error.kind)) stopped ||= error
      failed++
      if (!firstError) firstError = `${path}: ${error instanceof Error ? error.message : 'Upload failed'}`
    }
    async function transfer(batch: Transfer[]) {
      batch = batch.filter(file => !archiveBackupExcluded(file.path))
      if (!batch.length) return
      const remote = (file: Transfer) => '/inkrail-open/' + file.path
      let error: unknown
      let confirmed: string[] = []
      try {
        for (const file of batch) invalidate.run(account, file.path)
        if (batch.length === 1 || !client.uploadGroup) await client.upload(batch[0]!.local, remote(batch[0]!))
        else await client.uploadGroup(batch.map(file => file.local), posix.dirname(remote(batch[0]!)))
      } catch (cause: any) { error = cause; confirmed = cause?.completedPaths || [] }
      for (const file of batch) {
        if (error && !confirmed.includes(remote(file))) { failedFile(file.path, error); continue }
        try {
          if (!await stillMatches(file.local, file.stamp)) throw new Error('File changed during upload')
          save.run(account, file.path, file.stamp, file.digest)
          uploaded++
          checked++
        } catch (cause) { failedFile(file.path, cause) }
      }
      if (baseline && (concurrency === 1 || checked % concurrency === 0)) progress.run(checked)
    }
    async function flush() {
      if (!group.length) return
      const batch = group
      group = []
      // Refill one slot as soon as any upload finishes. A slow archive
      // mustn't leave seven other slots idle or block scanning the next book.
      if (pending.size >= concurrency) await Promise.race(pending)
      if (stopped || !active.get(owner)) return
      if (concurrency === 1) return transfer(batch)
      const task = transfer(batch).catch(error => { stopped ||= error }).finally(() => pending.delete(task))
      pending.add(task)
    }
    try {
      scan: for (const folder of downloadFolders) {
        for await (const path of downloadFiles(root, folder)) {
          if (offline.has(path)) continue
          if (stopped || !active.get(owner)) break scan
          if (grouped && group.length && posix.dirname(path) !== posix.dirname(group[0]!.path)) await flush()
          try {
            const local = resolve(root, path), stamp = await uploadStamp(local)
            const old = previous.get(account, path)
            if (old?.stamp === stamp) { checked++; continue }
            const digest = stamp.split(':')[3] || await sha256(local)
            if (stopped || !active.get(owner)) break scan
            if (old?.digest === digest) {
              if (!await stillMatches(local, stamp)) throw new Error('File changed during sync')
              save.run(account, path, stamp, digest)
              checked++
            } else {
              group.push({ path, local, stamp, digest })
              if (!grouped || group.length >= 24) await flush()
            }
          } catch (error) { failedFile(path, error) }
        }
      }
      await flush()
    } finally {
      await Promise.all(pending)
      if (baseline) progress.run(checked)
    }
    if (stopped) throw stopped
    if (!active.get(owner)) return
    if (baseline) db.prepare('UPDATE initial_backup SET pending=?, retry_at=?, checked=? WHERE id=1').run(Number(failed > 0), Date.now() + 900_000, checked)
    const message = failed ? `${uploaded} uploaded, ${failed} failed. ${firstError}` : `${uploaded} uploaded.`
    db.prepare('UPDATE schedule SET day=?, message=? WHERE id=1 AND owner=?').run(day, message, owner)
    if (!failed && !adapter) afterCloudSync('baidu', target, checked, uploaded)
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
