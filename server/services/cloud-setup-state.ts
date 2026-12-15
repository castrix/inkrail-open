import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dataRoot } from './storage'
import { BackupError, type CloudProvider, type catalogSummary } from './cloud-catalog'
import { libraryRevision } from './cloud-library'
import { cloudRemote } from './cloud-remote'
import { r2Client, r2Configured } from './r2-client'
import { unpackCatalog } from './cloud-catalog'

export type BackupAction = 'inspect' | 'publish' | 'initialize' | 'stream' | 'download'
export type BackupPhase = 'checking' | 'indexing' | 'saving' | 'downloading' | 'stopping' | 'paused' | 'ready' | 'failed'
export type Preview = {
  target: string, revision: string, kind: 'empty' | 'legacy' | 'index', own: boolean,
  summary?: ReturnType<typeof catalogSummary>, checkedAt: number
}
export type MountedLibrary = { provider: CloudProvider, target: string, revision: string, mode: 'stream' | 'local' }
export const setupPath = () => resolve(dataRoot(), 'settings', 'cloud-setup.sqlite')
export function setupDb() {
  const path = setupPath()
  mkdirSync(resolve(dataRoot(), 'settings'), { recursive: true })
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout=5000')
    if (!db.prepare('PRAGMA user_version').get()?.user_version) {
      db.exec("CREATE TABLE IF NOT EXISTS host(id INTEGER PRIMARY KEY, writer TEXT NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS seen(provider TEXT PRIMARY KEY, body TEXT NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS writers(provider TEXT PRIMARY KEY, target TEXT NOT NULL, stamp TEXT DEFAULT '');" +
        "CREATE TABLE IF NOT EXISTS library(id INTEGER PRIMARY KEY,provider TEXT,target TEXT,revision TEXT,mode TEXT);" +
        "CREATE TABLE IF NOT EXISTS torrents(hash TEXT PRIMARY KEY);" +
        "CREATE TABLE IF NOT EXISTS tasks(provider TEXT PRIMARY KEY,id TEXT,action TEXT,phase TEXT,lease INTEGER,issue TEXT DEFAULT ''," +
        "done INTEGER DEFAULT 0,bytes INTEGER DEFAULT 0,total INTEGER DEFAULT 0,totalBytes INTEGER DEFAULT 0,cancel INTEGER DEFAULT 0);" +
        "PRAGMA user_version=1")
    }
    if (!db.prepare('SELECT 1 FROM host WHERE id=1').get()) db.prepare('INSERT OR IGNORE INTO host VALUES(1,?)').run(randomUUID())
    return db
  } catch (error) { db.close(); throw error }
}

export const hostWriter = (db: DatabaseSync) => String(db.prepare('SELECT writer FROM host WHERE id=1').get()!.writer)
export function mounted(db: DatabaseSync) {
  return db.prepare('SELECT provider,target,revision,mode FROM library WHERE id=1').get() as MountedLibrary | undefined
}
export function currentMount() {
  if (!existsSync(setupPath())) return
  const db = setupDb()
  try { return mounted(db) } finally { db.close() }
}
export function preview(db: DatabaseSync, provider: CloudProvider): Preview | undefined {
  const row = db.prepare('SELECT body FROM seen WHERE provider=?').get(provider)
  return row ? JSON.parse(String(row.body)) : undefined
}
export function savePreview(db: DatabaseSync, provider: CloudProvider, info: Preview) {
  db.prepare('INSERT OR REPLACE INTO seen VALUES(?,?)').run(provider, JSON.stringify(info))
}
export function writerRecord(db: DatabaseSync, provider: CloudProvider) {
  return db.prepare('SELECT target,stamp FROM writers WHERE provider=?').get(provider)
}
export function registerWriter(db: DatabaseSync, provider: CloudProvider, target: string, stamp = '') {
  db.prepare('INSERT OR REPLACE INTO writers VALUES(?,?,?)').run(provider, target, stamp)
}

// Existing, actively backed-up accounts can upgrade in place. A new install
// or an account change must finish discovery before writing to that target.
export function backupAllowed(provider: CloudProvider, target: string, existingReceipts: boolean) {
  const db = setupDb()
  try {
    if (mounted(db)) return false
    const previous = writerRecord(db, provider)
    const remote = preview(db, provider)
    if (remote?.target === target && remote.kind === 'index' && !remote.own) return false
    if (previous) return previous.target === target
    if (!existingReceipts || (remote && remote.target !== target)) return false
    registerWriter(db, provider, target)
    return true
  } finally { db.close() }
}

// A legacy installation may have receipts but no writer ID. Check the remote
// before the first upgraded sync so a second host cannot replace its files.
export async function enrollBackup(provider: CloudProvider, target: string, existingReceipts: boolean) {
  const db = setupDb()
  try {
    if (!writerRecord(db,provider) && existingReceipts && !mounted(db)) {
      const remote = await cloudRemote(provider)
      if (remote.target !== target) return false
      const item = await remote.index()
      if (item && (await unpackCatalog(item.data, provider)).writer !== hostWriter(db)) return false
    }
    return backupAllowed(provider,target,existingReceipts)
  } finally { db.close() }
}

// A different bucket must never inherit the last bucket's preview or actions.
export async function r2SetupStatus(db: DatabaseSync) {
  let target = ''
  try { if (r2Configured()) target = (await r2Client()).identity } catch { /* shown by the connection status */ }
  return setupStatus(db, 'r2', target)
}

export function setupStatus(db: DatabaseSync, provider: CloudProvider, target?: string) {
  const saved = preview(db, provider)
  const info = target === undefined || saved?.target === target ? saved : undefined
  const owner = writerRecord(db, provider)
  const writer = target === undefined || owner?.target === target ? owner : undefined
  const job = db.prepare('SELECT action,phase,lease,issue,done,bytes,total,totalBytes FROM tasks WHERE provider=?').get(provider)
  const running = Number(job?.lease || 0) > Date.now()
  const interrupted = !running && !!job?.lease
  return {
    writer: !!writer && (!info || (info.target === writer.target && (info.kind !== 'index' || info.own))),
    preview: info ? { kind: info.kind, revision: info.revision, summary: info.summary, checkedAt: info.checkedAt, own: info.own } : null,
    job: job ? {
      action: String(job.action) as BackupAction, phase: (interrupted ? 'paused' : String(job.phase)) as BackupPhase,
      running, issue: interrupted ? 'interrupted' : String(job.issue), done: Number(job.done), bytes: Number(job.bytes),
      total: Number(job.total), totalBytes: Number(job.totalBytes)
    } : null
  }
}

const lease = () => Date.now() + 90_000
export function finishSetup(db: DatabaseSync, id: string, phase: BackupPhase, issue = '') {
  db.prepare('UPDATE tasks SET phase=?,issue=?,lease=0 WHERE id=? AND lease>0').run(phase, issue, id)
}
export function taskControl(db: DatabaseSync, id: string) {
  const owned = db.prepare('SELECT cancel FROM tasks WHERE id=? AND lease>0')
  let stopped = false
  const heartbeat = setInterval(() => {
    try {
      if (!db.prepare('UPDATE tasks SET lease=? WHERE id=? AND lease>0 AND cancel=0').run(lease(), id).changes) stopped = true
    } catch { stopped = true }
  }, 2000)
  const progress = db.prepare('UPDATE tasks SET phase=?,done=?,bytes=?,total=?,totalBytes=?,lease=? WHERE id=? AND cancel=0')
  return {
    check() {
      if (stopped || owned.get(id)?.cancel !== 0) throw new BackupError('paused')
    },
    report(phase: BackupPhase, done = 0, bytes = 0, total = 0, totalBytes = 0) {
      if (!progress.run(phase, done, bytes, total, totalBytes, lease(), id).changes) throw new BackupError('paused')
    },
    close() { clearInterval(heartbeat) }
  }
}
export type TaskControl = ReturnType<typeof taskControl>

export function pauseDownload(provider: CloudProvider) {
  const db = setupDb()
  try {
    db.prepare("UPDATE tasks SET cancel=1,phase='stopping' WHERE provider=? AND phase='downloading' AND lease>?").run(provider, Date.now())
  } finally { db.close() }
}

export function startSetup(provider: CloudProvider, action: BackupAction, revision = '') {
  const db = setupDb()
  const id = randomUUID()
  try {
    db.exec('BEGIN IMMEDIATE')
    const inUse = db.prepare("SELECT 1 FROM tasks WHERE lease>? AND (provider=? OR action IN ('stream','download') OR ? IN ('stream','download'))").get(Date.now(), provider, action)
    if (inUse) throw new BackupError('busy')
    const mount = mounted(db)
    if (mount && action !== 'download') throw new BackupError('conflict')
    if (action !== 'publish' && action !== 'inspect') {
      const scan = preview(db, provider)
      if (mount) {
        if (action !== 'download' || mount.provider !== provider || mount.revision !== revision || mount.mode !== 'stream') throw new BackupError('conflict')
      } else if (!scan || scan.revision !== revision || Date.now() - scan.checkedAt > 15 * 60_000) throw new BackupError('changed')
    }
    db.prepare("INSERT OR REPLACE INTO tasks(provider,id,action,phase,lease) VALUES(?,?,?,?,?)").run(provider, id, action, 'checking', lease())
    db.exec('COMMIT')
    const failed = () => {
      const state = setupDb()
      try { finishSetup(state, id, 'failed', 'local') } finally { state.close() }
    }
    // The index can contain hundreds of thousands of files. Keep validation,
    // compression and SQLite bulk inserts away from the UI request thread.
    const worker = spawn(process.execPath, ['--import', 'tsx', resolve('workers/cloud-backup.ts'), provider, action, id, revision], {
      stdio: 'ignore', windowsHide: true, env: { ...process.env, DATA_DIR: dataRoot() }
    })
    worker.on('error', failed)
    worker.on('exit', code => { if (code !== 0) failed() })
    worker.unref()
  } finally { db.close() }
}

export function afterCloudSync(provider: CloudProvider, target: string, count: number, uploaded: number) {
  const db = setupDb()
  try {
    const owner = writerRecord(db, provider)
    if (!owner || owner.target !== target) return
    if (!uploaded && owner.stamp === count + ':' + libraryRevision()) return
    // If another setup task is running, retry publication at the next scan.
    db.prepare("UPDATE writers SET stamp='' WHERE provider=?").run(provider)
    if (!setupStatus(db, provider).job?.running) startSetup(provider, 'publish')
  } catch (error) {
    if (!(error instanceof BackupError && error.code === 'busy')) console.warn('[cloud] Recovery index update deferred.')
  } finally { db.close() }
}
