import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dataRoot } from './storage'
import { r2DeletionStatus } from './r2-delete-queue'
import { type R2Client, r2Client, r2Configured, R2Error } from './r2-client'

// Keep credentials, URLs, and user-facing settings separate from file receipts.
// Switching buckets never inherits permission to start a new upload.
export async function r2Database() {
  const dir = resolve(dataRoot(), 'settings')
  await mkdir(dir, { recursive: true })
  const db = new DatabaseSync(resolve(dir, 'inkrail-r2.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout=5000')
    if (Number(db.prepare('PRAGMA user_version').get()?.user_version) < 1) {
      db.exec(`
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS sync (
          target TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0,
          owner TEXT DEFAULT '', lease INTEGER DEFAULT 0, phase TEXT DEFAULT '',
          total INTEGER DEFAULT 0, totalBytes INTEGER DEFAULT 0,
          ready INTEGER DEFAULT 0, readyBytes INTEGER DEFAULT 0,
          sent INTEGER DEFAULT 0, sentBytes INTEGER DEFAULT 0, failed INTEGER DEFAULT 0,
          error TEXT DEFAULT '', started INTEGER DEFAULT 0, finished INTEGER DEFAULT 0, next INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS copies (
          target TEXT, path TEXT, stamp TEXT NOT NULL, bytes INTEGER NOT NULL, md5 TEXT NOT NULL, mime TEXT NOT NULL,
          PRIMARY KEY(target,path)
        ) WITHOUT ROWID;
        PRAGMA user_version=1;
      `)
    }
    db.exec('PRAGMA synchronous=NORMAL')
    return db
  } catch (error) { db.close(); throw error }
}

export function r2Issue(error: unknown) {
  if (error instanceof R2Error) return error.code
  if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return 'changed'
  return 'local'
}

function status(client?: R2Client, row?: Record<string, unknown>, issue?: string) {
  const running = Number(row?.lease || 0) > Date.now()
  const elapsed = (Date.now() - Number(row?.started || 0)) / 1000
  return {
    deletionPending: 0, deletionFailed: 0, deletionError: '', deletionNext: 0,
    configured: !!client || r2Configured(), bucket: client?.bucket || '', enabled: Boolean(row?.enabled),
    bytesPerSecond: running && row?.started && elapsed > 0 ? Math.round(Number(row.sentBytes) / elapsed) : 0,
    running, phase: running ? String(row?.phase || '') : '',
    total: Number(row?.total || 0), totalBytes: Number(row?.totalBytes || 0),
    ready: Number(row?.ready || 0), readyBytes: Number(row?.readyBytes || 0),
    sent: Number(row?.sent || 0), sentBytes: Number(row?.sentBytes || 0),
    failed: Number(row?.failed || 0), error: issue || String(row?.error || ''),
    started: Number(row?.started || 0), finished: Number(row?.finished || 0),
    next: Number(row?.next || 0)
  }
}

export async function r2Status(client?: R2Client) {
  if (!client && !r2Configured()) return status()
  try {
    client ||= await r2Client()
    const db = await r2Database()
    try { return { ...status(client, db.prepare('SELECT * FROM sync WHERE target=?').get(client.identity)), ...await r2DeletionStatus(client.identity) } }
    finally { db.close() }
  } catch (error) { return status(undefined, undefined, r2Issue(error)) }
}

export async function setR2Sync(change: { enabled?: boolean, syncNow?: boolean }, client?: R2Client) {
  client ||= await r2Client()
  const db = await r2Database()
  try {
    db.prepare('INSERT OR IGNORE INTO sync(target) VALUES(?)').run(client.identity)
    if (change.enabled !== undefined) {
      db.prepare('UPDATE sync SET enabled=?,next=0 WHERE target=?').run(Number(change.enabled), client.identity)
    } else if (change.syncNow) {
      db.prepare('UPDATE sync SET next=0 WHERE target=? AND enabled=1 AND lease<=?').run(client.identity, Date.now())
    }
  } finally { db.close() }
}
