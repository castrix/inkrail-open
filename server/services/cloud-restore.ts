import { randomUUID } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { link, lstat, mkdir, open, readFile, readdir, realpath, statfs, unlink } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { DatabaseSync } from 'node:sqlite'
import { baiduDatabase, baiduSettings } from './baidu-sync'
import { r2Database } from './r2-state'
import { blobDigest, multipartDigests, PART_BYTES } from './r2-multipart'
import { fileRanges } from './file-ranges'
import { dataRoot, writeAtomic } from './storage'
import { fingerprint, sha256 } from './download-inventory'
import { BackupError, type BackupCatalog, type BackupFile, catalogSummary, portablePath, sha, unpackCatalog } from './cloud-catalog'
import { installCatalog, localLibrary } from './cloud-library'
import { type CloudRemote, issueCode } from './cloud-remote'
import { mounted, type TaskControl } from './cloud-setup-state'

const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT'
const planFile = (revision: string) => {
  if (!/^[a-f0-9]{64}$/.test(revision)) throw new BackupError('invalid')
  return resolve(dataRoot(), 'settings', 'restore-' + revision + '.json.gz')
}

async function destination(path: string) {
  if (!portablePath(path)) throw new BackupError('invalid')
  let dir = dataRoot()
  for (const name of path.split('/').slice(0, -1)) {
    dir = join(dir, name)
    let stat = await lstat(dir).catch(error => { if (!missing(error)) throw error })
    if (!stat) {
      await mkdir(dir).catch(error => { if (error.code !== 'EEXIST') throw error })
      stat = await lstat(dir)
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new BackupError('conflict')
  }
  const target = resolve(dataRoot(), path)
  const actual = relative(await realpath(dataRoot()), await realpath(dirname(target))).split(sep).join('/')
  if (actual !== path.slice(0, path.lastIndexOf('/'))) throw new BackupError('conflict')
  return target
}

async function digest(path: string, hash: string) {
  if (hash.length === 64) return sha256(path)
  if (hash.includes('-')) return (await multipartDigests(await fileRanges(path, PART_BYTES))).md5
  return blobDigest(await openAsBlob(path))
}

async function copyOne(remote: CloudRemote, file: BackupFile, signal: AbortSignal, verified?: string) {
  signal.throwIfAborted()
  const target = await destination(file.path)
  const existing = await lstat(target).catch(error => { if (!missing(error)) throw error })
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isFile() || existing.size !== file.bytes) throw new BackupError('conflict')
    const stamp = await fingerprint(target)
    if (verified !== stamp && (await digest(target, file.hash) !== file.hash || stamp !== await fingerprint(target))) throw new BackupError('conflict')
    return stamp
  }
  // A hard link publishes verified bytes atomically without ever overwriting a
  // file that another download placed here while the request was in flight.
  const temp = join(dirname(target), '.restore-' + randomUUID() + '.tmp')
  const handle = await open(temp, 'wx', 0o600)
  try {
    try {
      if (file.metadata !== undefined) await handle.writeFile(file.metadata, 'utf8')
      else {
        const response = await remote.read(file, signal)
        const reader = response.body!.getReader()
        let count = 0
        try {
          for (;;) {
            signal.throwIfAborted()
            const { done, value } = await reader.read()
            if (done) break
            count += value.byteLength
            if (count > file.bytes) throw new BackupError('integrity')
            await handle.writeFile(value)
          }
          if (count !== file.bytes) throw new BackupError('integrity')
        } finally { await reader.cancel().catch(() => {}) }
      }
    } finally { await handle.close() }
    if (await digest(temp, file.hash) !== file.hash) throw new BackupError('integrity')
    signal.throwIfAborted()
    await link(temp, target).catch(error => {
      if (error.code === 'EEXIST') throw new BackupError('conflict')
      throw error
    })
  } finally { await unlink(temp).catch(() => {}) }
  return fingerprint(target)
}

async function copyWithRetry(remote: CloudRemote, file: BackupFile, signal: AbortSignal, verified?: string) {
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(Math.min(2_147_483_647, 60_000 + Math.ceil(file.bytes / 256)))
    try { return await copyOne(remote, file, AbortSignal.any([signal, timeout]), verified) }
    catch (cause) {
      signal.throwIfAborted()
      const issue = issueCode(cause)
      if (attempt >= 2 || !['unavailable','integrity'].includes(issue)) throw cause
      await wait(500 * 2 ** attempt, undefined, { signal })
    }
  }
}

// An empty database can still point at a populated data directory. Walk the
// existing tree only and check matching files before trusting local fallbacks.
// Never follow a link or create one directory per book just to stream it.
async function existingFiles(files: BackupFile[]) {
  const byPath = new Map(files.map(file => [file.path.normalize('NFC').toLowerCase(), file]))
  const stamps = new Map<string, string>()
  const folders = new Set(files.map(file => file.path.split('/')[0]!))
  async function visit(dir: string) {
    const info = await lstat(resolve(dataRoot(),dir)).catch(error => { if (!missing(error)) throw error })
    if (!info) return
    if (info.isSymbolicLink() || !info.isDirectory()) throw new BackupError('conflict')
    for (const entry of await readdir(resolve(dataRoot(),dir), { withFileTypes:true })) {
      const path = dir + '/' + entry.name
      if (entry.isSymbolicLink()) throw new BackupError('conflict')
      if (entry.isDirectory()) { await visit(path); continue }
      const file = byPath.get(path.normalize('NFC').toLowerCase())
      if (!file) continue
      if (path !== file.path || !entry.isFile()) throw new BackupError('conflict')
      const local = resolve(dataRoot(),path)
      const before = await fingerprint(local)
      if (await digest(local,file.hash) !== file.hash || await fingerprint(local) !== before) throw new BackupError('conflict')
      stamps.set(path,before)
    }
  }
  for (const folder of folders) await visit(folder)
  return stamps
}

// The cloud receipts make the reader usable before the first media download.
// A later "Download to PC" uses the same pinned revision, including after a restart.
export async function mountBackup(db: DatabaseSync, remote: CloudRemote, revision: string, task: TaskControl) {
  const current = mounted(db)
  if (current) {
    if (current.target !== remote.target || current.provider !== remote.provider || current.revision !== revision) throw new BackupError('changed')
    const data = await readFile(planFile(revision))
    if (sha(data) !== revision) throw new BackupError('integrity')
    return unpackCatalog(data, remote.provider)
  }
  if (!localLibrary().empty) throw new BackupError('conflict')
  const item = await remote.index()
  if (!item || item.revision !== revision) throw new BackupError('changed')
  const catalog = await unpackCatalog(item.data, remote.provider)
  if (!catalog.titles.length) throw new BackupError('incomplete')
  task.check()
  const stamps = await existingFiles(catalog.files)
  const sidecars = catalog.files.filter(f => f.metadata !== undefined)
  task.report('indexing', 0, 0, sidecars.length)
  for (const file of sidecars) {
    task.check()
    const stamp = await copyOne(remote, file, new AbortController().signal)
    stamps.set(file.path, stamp)
  }
  await writeAtomic(planFile(revision), item.data)
  const active = await baiduSettings()
  if (active.running) throw new BackupError('busy')
  if (remote.provider === 'r2') (await r2Database()).close()
  task.check()
  installCatalog(catalog, remote.target, remote.account, revision, stamps)
  return catalog
}

export async function downloadBackup(db: DatabaseSync, remote: CloudRemote, catalog: BackupCatalog, task: TaskControl) {
  const mount = mounted(db)
  if (!mount || mount.target !== remote.target || mount.provider !== remote.provider) throw new BackupError('changed')
  const r2 = remote.provider === 'r2'
  const receipts = await (r2 ? r2Database() : baiduDatabase())
  const summary = catalogSummary(catalog)
  const controller = new AbortController()
  const { signal } = controller
  let next = 0, done = 0, bytes = 0, problem: unknown
  const report = () => task.report('downloading', done, bytes, summary.files, summary.bytes)
  const fail = (cause: unknown) => { problem ||= cause; controller.abort() }
  let heartbeat: ReturnType<typeof setInterval> | undefined
  try {
    const lookup = receipts.prepare(r2 ? 'SELECT stamp FROM copies WHERE target=? AND path=?' : 'SELECT stamp FROM uploaded WHERE account=? AND path=?')
    const mark = receipts.prepare(r2 ? 'UPDATE copies SET stamp=? WHERE target=? AND path=? AND md5=?' : 'UPDATE uploaded SET stamp=? WHERE account=? AND path=? AND digest=?')
    const identity = r2 ? remote.target : remote.account
    const files = catalog.files.slice().sort((a,b) => b.bytes - a.bytes)
    report()
    const free = await statfs(dataRoot(), { bigint: true })
    const remaining = files.reduce((sum, file) => {
      const stamp = String(lookup.get(identity, file.path)?.stamp || '')
      return sum + (stamp.startsWith('cloud:') ? file.bytes : 0)
    }, 0)
    if (BigInt(remaining) > free.bavail * free.bsize) throw new BackupError('space')
    heartbeat = setInterval(() => {
      try { task.check(); report() } catch (error) { fail(error) }
    }, 600)
    async function transfer() {
      try {
        while (next < files.length && !signal.aborted) {
          const file = files[next++]!
          const known = lookup.get(identity, file.path)
          if (!known) throw new BackupError('changed')
          const stamp = await copyWithRetry(remote, file, signal, String(known.stamp))
          if (!mark.run(stamp, identity, file.path, file.hash).changes) throw new BackupError('changed')
          done++
          bytes += file.bytes
        }
      } catch (error) { fail(error) }
    }
    await Promise.all(Array.from({ length: r2 ? 10 : 4 }, transfer))
    if (problem) throw problem
    task.check()
    report()
    if (done !== summary.files || bytes !== summary.bytes) throw new BackupError('incomplete')
    db.prepare("UPDATE library SET mode='local' WHERE id=1 AND target=?").run(remote.target)
    await baiduSettings(undefined, false)
  } finally {
    clearInterval(heartbeat)
    receipts.close()
  }
}
