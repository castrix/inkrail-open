import { createHash } from 'node:crypto'
import { relative, sep } from 'node:path'
import { createError } from 'h3'
import { baiduDatabase } from './baidu-sync'
import { r2Database } from './r2-state'
import { currentMount } from './cloud-setup-state'
import { portablePath } from './cloud-catalog'
import { cloudRemote } from './cloud-remote'
import { dataRoot } from './storage'

// Direct CDN reads can fail on a new origin before CORS has been configured.
// Relay only a known, missing file from the mounted account. Never publish it,
// follow a remote URL from metadata, or save the book as a side effect.
export async function recoverMissing(error: unknown, stored: string, limit: number) {
  if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
  const mount = currentMount()
  const path = relative(dataRoot(), stored).split(sep).join('/')
  if (mount?.mode !== 'stream' || !portablePath(path)) throw error
  try {
    const remote = await cloudRemote(mount.provider)
    if (remote.target !== mount.target) throw new Error()
    const r2 = mount.provider === 'r2'
    const db = await (r2 ? r2Database() : baiduDatabase())
    let receipt
    try {
      receipt = r2
        ? db.prepare('SELECT stamp,bytes,md5 AS hash FROM copies WHERE target=? AND path=?').get(mount.target,path)
        : db.prepare('SELECT stamp,digest AS hash FROM uploaded WHERE account=? AND path=?').get(remote.account,path)
    } finally { db.close() }
    if (!receipt) throw new Error()
    const stamp = String(receipt.stamp)
    const bytes = Number(receipt.bytes ?? stamp.split(':')[stamp.startsWith('cloud:') ? 1 : 0])
    const hash = String(receipt.hash)
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > limit) throw new Error()
    const response = await remote.read({ path, bytes, hash }, AbortSignal.timeout(45_000))
    const reader = response.body!.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      for (;;) {
        const part = await reader.read()
        if (part.done) break
        total += part.value.byteLength
        if (total > bytes) throw new Error()
        chunks.push(part.value)
      }
    } finally { await reader.cancel().catch(() => {}) }
    if (total !== bytes) throw new Error()
    const body = Buffer.concat(chunks)
    // Multipart ETags have already been checked by the S3 reader.
    if (!hash.includes('-') && createHash(r2 ? 'md5' : 'sha256').update(body).digest('hex') !== hash) throw new Error()
    return body
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'Cannot read this file from the cloud. Check your backup connection.' })
  }
}
