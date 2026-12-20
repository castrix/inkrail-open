import { realpath } from 'node:fs/promises'
import { basename, relative, sep } from 'node:path'
import { getQuery, sendRedirect, setHeader, type H3Event } from 'h3'
import { readerMedia } from '../../shared/utils/reader-media'
import { storedMediaReference } from './archive-files'
import { baiduSettings } from './baidu-sync'
import { storedCdnUrl } from './baidu-cdn'
import { stillMatches } from './download-inventory'
import { r2Client, type R2Client } from './r2-client'
import { r2Database } from './r2-state'
import { r2ObjectKey } from './r2-sync'
import { dataRoot } from './storage'
import { archiveStoredExcluded, archiveBackupExcluded } from './archive-backup-policy'

export type Delivery = { cdn: boolean, provider: 'baidu' | 'r2' }
type Options = { poster?: boolean, attachment?: boolean }

// Only the sync worker can publish objects. A missing, changing or unsupported
// item continues to load locally. Never send it to a different cloud provider.
export async function storedR2Url(stored: string, options: Options = {}, client?: R2Client) {
  const ref = storedMediaReference(stored)
  if (ref.archived || (options.poster && readerMedia(ref.path)?.mediaType === 'video')) return null
  const path = relative(dataRoot(), ref.path).split(sep).join('/')
  if (archiveBackupExcluded(path)) return null
  try {
    const key = r2ObjectKey(path)
    client ||= await r2Client()
    const db = await r2Database()
    let receipt
    try { receipt = db.prepare('SELECT stamp FROM copies WHERE target=? AND path=?').get(client.identity, path) }
    finally { db.close() }
    if (!receipt) return null
    try {
      if (!await stillMatches(ref.path, String(receipt.stamp))) return null
      if (relative(await realpath(dataRoot()), await realpath(ref.path)).split(sep).join('/') !== path) return null
    } catch (cause) {
      // The library may still reference an already backed-up, offloaded file.
      if ((cause as NodeJS.ErrnoException)?.code !== 'ENOENT') throw cause
    }
    return await client.sign(key, 1800, options.attachment ? basename(path) : undefined)
  } catch { return null }
}

export async function deliveryUrl(delivery: Delivery, stored: string, options: Options = {}) {
  if (!delivery.cdn || archiveStoredExcluded(stored)) return null
  return delivery.provider === 'r2' ? storedR2Url(stored, options) : storedCdnUrl(stored, options.poster)
}

export async function deliveryFor(event: H3Event) {
  const { cdn, provider } = await baiduSettings()
  return { provider, cdn: cdn && getQuery(event).local !== '1' && event.method !== 'HEAD' }
}

export function redirectDownload(event: H3Event, url: string) {
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'referrer-policy', 'no-referrer')
  return sendRedirect(event, url, 307)
}
