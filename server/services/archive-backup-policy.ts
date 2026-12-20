import { existsSync, mkdirSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dataRoot } from './storage'
import { storedMediaReference } from './archive-files'

const file = () => resolve(dataRoot(), 'settings', 'archive-backup-policy.sqlite')
export function archiveBackupPaths() {
  const dbFile = file()
  if (!existsSync(dbFile)) return new Set<string>()
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=5000')
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='excluded'").get()) return new Set<string>()
    return new Set((db.prepare('SELECT path FROM excluded ORDER BY path').all()).map(r => String(r.path)))
  } finally { db.close() }
}
export const archiveBackupExcluded = (path: string) => path.startsWith('archives/') && archiveBackupPaths().has(path)
export function archiveStoredExcluded(stored: string) {
  const { path } = storedMediaReference(stored)
  return archiveBackupExcluded(relative(dataRoot(), path).split(sep).join('/'))
}
export function setArchiveBackupExcluded(path: string, exclude: boolean) {
  if (!/^archives\/[a-z0-9][a-z0-9._-]{1,127}$/i.test(path)) throw new Error('Invalid archive path')
  mkdirSync(resolve(dataRoot(), 'settings'), { recursive: true })
  const db = new DatabaseSync(file())
  try {
    db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS excluded(path TEXT PRIMARY KEY)')
    db.prepare(exclude ? 'INSERT OR IGNORE INTO excluded(path) VALUES(?)' : 'DELETE FROM excluded WHERE path=?').run(path)
  } finally { db.close() }
}
