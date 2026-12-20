import { lstat, realpath } from 'node:fs/promises'
import { resolve, relative, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { dataRoot } from './storage'
import { baiduDatabase, baiduSettings } from './baidu-sync'
import { r2Database, setR2Sync } from './r2-state'
import { downloadFiles, downloadFolders, stillMatches } from './download-inventory'
import { archiveBackupPaths } from './archive-backup-policy'
import {
  BackupError, catalogSummary, packCatalog, portablePath, sha, unpackCatalog, type BackupFile
} from './cloud-catalog'
import { catalogFromLibrary, libraryRevision, localLibrary } from './cloud-library'
import { type CloudRemote } from './cloud-remote'
import {
  hostWriter, mounted, preview, registerWriter, savePreview, writerRecord, type Preview, type BackupAction, type TaskControl
} from './cloud-setup-state'
import { downloadBackup, mountBackup } from './cloud-restore'

export async function inspectBackup(db: DatabaseSync, remote: CloudRemote): Promise<Preview> {
  const { provider, target } = remote
  const object = await remote.index()
  let info: Preview
  if (object) {
    const data = await unpackCatalog(object.data, provider)
    info = { kind: 'index', revision: object.revision, target, summary: catalogSummary(data), checkedAt: Date.now(), own: data.writer === hostWriter(db) }
  } else {
    const kind = await remote.hasDownloads() ? 'legacy' : 'empty'
    info = { kind, revision: sha(kind + ':' + target), target, checkedAt: Date.now(), own: writerRecord(db, provider)?.target === target }
  }
  savePreview(db, provider, info)
  return info
}

// A receipt alone can be left behind after a local deletion. Include only
// this scan's managed files, with the exact version that completed upload.
async function inventory(remote: CloudRemote, task: TaskControl, priorFiles: BackupFile[] = []) {
  const isR2 = remote.provider === 'r2'
  const receipts = await (isR2 ? r2Database() : baiduDatabase())
  const root = dataRoot(), actual = await realpath(root)
  const files: BackupFile[] = []
  const offline = archiveBackupPaths()
  const prior = new Map(priorFiles.filter(file => offline.has(file.path)).map(file => [file.path,file]))
  try {
    const previous = receipts.prepare(isR2
      ? 'SELECT stamp,bytes,md5 AS hash,mime FROM copies WHERE target=? AND path=?'
      : 'SELECT stamp,digest AS hash FROM uploaded WHERE account=? AND path=?')
    async function check(path: string) {
      if (!portablePath(path)) throw new BackupError('invalid')
      const receipt = previous.get(isR2 ? remote.target : remote.account, path)
      if (!receipt) throw new BackupError('incomplete')
      const disk = resolve(root, path)
      const stamp = String(receipt.stamp)
      if (relative(actual, await realpath(disk)).split(sep).join('/') !== path || !await stillMatches(disk, stamp)) throw new BackupError('incomplete')
      files.push({ path, hash: String(receipt.hash), bytes: Number(receipt.bytes ?? stamp.split(':')[0]),
        ...(isR2 ? { mime: String(receipt.mime) } : {}) })
    }
    for (const folder of downloadFolders) {
      const dir = await lstat(resolve(root, folder)).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e })
      if (!dir) continue
      if (!dir.isDirectory() || dir.isSymbolicLink()) throw new BackupError('invalid')
      const batch: string[] = []
      for await (const name of downloadFiles(root, folder)) {
        if (offline.has(name)) {
          const preserved = prior.get(name)
          if (preserved) files.push(preserved)
          continue
        }
        if (name.split('/').some(part => part.startsWith('.'))) continue
        batch.push(name)
        if (batch.length >= 32) {
          task.check()
          await Promise.all(batch.splice(0).map(check))
          if (files.length % 2048 === 0) task.report('indexing', files.length)
        }
      }
      await Promise.all(batch.map(check))
    }
  } finally { receipts.close() }
  return files.sort((a,b) => a.path < b.path ? -1 : a.path === b.path ? 0 : 1)
}

export async function publishIndex(db: DatabaseSync, remote: CloudRemote, task: TaskControl) {
  const { provider, target } = remote
  const writer = hostWriter(db)
  if (writerRecord(db, provider)?.target !== target) throw new BackupError('setup')
  const previous = await remote.index()
  let prior = 0, priorFiles: BackupFile[] = []
  if (previous) {
    const data = await unpackCatalog(previous.data, provider)
    if (data.writer !== writer) throw new BackupError('remote')
    prior = data.titles.length
    priorFiles = data.files
  }
  task.report('indexing')
  const watermark = libraryRevision()
  const files = await inventory(remote, task, priorFiles)
  const catalog = await catalogFromLibrary(provider, writer, files)
  // A reset or a mistakenly selected empty database must not wipe a good index.
  if (prior && !catalog.titles.length) throw new BackupError('conflict')
  if (watermark !== libraryRevision()) throw new BackupError('changed')
  const bytes = await packCatalog(catalog)
  task.check()
  task.report('saving')
  await remote.publish(bytes, previous)
  const revision = sha(bytes)
  const check = await remote.index()
  if (!check || check.revision !== revision) throw new BackupError('integrity')
  savePreview(db, provider, { target, revision, kind: 'index', own: true, summary: catalogSummary(catalog), checkedAt: Date.now() })
  registerWriter(db, provider, target, files.length + ':' + watermark)
}

export async function runSetup(db: DatabaseSync, remote: CloudRemote, action: BackupAction, task: TaskControl, revision = '') {
  const { provider, target } = remote
  if (action === 'inspect') { await inspectBackup(db, remote); return }
  if (action === 'publish') return publishIndex(db, remote, task)
  const seen = preview(db, provider)
  const mount = mounted(db)
  if (mount && action === 'download' && mount.target === target && mount.provider === provider) {
    const catalog = await mountBackup(db, remote, mount.revision, task)
    return downloadBackup(db, remote, catalog, task)
  }
  if (!seen || seen.target !== target || seen.revision !== revision) throw new BackupError('changed')
  if (action === 'initialize') {
    if (mount || seen.kind !== 'empty') throw new BackupError('conflict')
    const confirmed = await inspectBackup(db, remote)
    if (confirmed.kind !== 'empty' || confirmed.revision !== revision) throw new BackupError('changed')
    registerWriter(db, provider, target)
    if (provider === 'r2') await setR2Sync({ enabled: true })
    else {
      const baidu = await baiduDatabase()
      try {
        baidu.exec('BEGIN IMMEDIATE; UPDATE schedule SET paused=0 WHERE id=1; UPDATE initial_backup SET pending=1,retry_at=0 WHERE id=1; COMMIT')
      } finally { baidu.close() }
    }
    return
  }
  if (seen.kind !== 'index' || !seen.summary?.titles) throw new BackupError('incomplete')
  if (mount || !localLibrary().empty || writerRecord(db, 'r2') || writerRecord(db, 'baidu')) throw new BackupError('conflict')
  if ((await baiduSettings()).running) throw new BackupError('busy')
  task.report('indexing')
  const catalog = await mountBackup(db, remote, revision, task)
  if (action === 'download') await downloadBackup(db, remote, catalog, task)
}
