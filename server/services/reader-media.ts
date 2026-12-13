import { baiduSettings } from './baidu-sync'
import { redirectToBaidu, storedCdnUrl } from './baidu-cdn'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createError, getHeader, sendStream, setHeader, setResponseStatus, type H3Event } from 'h3'
import { readerMedia } from '../../shared/utils/reader-media'
import { archiveBinary, MAX_MEDIA, storedMediaReference } from './archive-files'
import { dataRoot } from './storage'

const preparing = new Map<string, Promise<string>>()
export async function playableMediaPath(stored: string) {
  const reference = storedMediaReference(stored)
  if (!reference.archived) return reference.path
  const archive = await stat(reference.path)
  const identity = createHash('sha256').update(`${stored}:${archive.size}:${archive.mtimeMs}`).digest('hex')
  const path = resolve(dataRoot(), 'archives', 'media-cache', `${identity}${extname(reference.entry).toLowerCase()}`)
  if (await stat(path).then(() => true, () => false)) return path
  if (preparing.has(path)) return preparing.get(path)!
  const task = (async () => {
    await mkdir(resolve(dataRoot(), 'archives', 'media-cache'), { recursive: true })
    const temporary = `${path}.${process.pid}.tmp`
    const child = spawn(await archiveBinary(), ['x', '-so', '-spd', '-p', '--', reference.path, reference.entry], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let error = '', bytes = 0
    child.stderr.on('data', chunk => { if (error.length < 2000) error += chunk.toString() })
    const exited = new Promise<void>((done, fail) => {
      child.once('error', fail)
      child.once('close', code => code === 0 ? done() : fail(new Error(error.trim() || 'Could not prepare this media file')))
    })
    const timer = setTimeout(() => child.kill(), 10 * 60_000)
    const limit = new Transform({ transform(chunk: Buffer, _encoding, callback) { bytes += chunk.length; callback(bytes > MAX_MEDIA ? new Error('Media exceeds the 5 GB file limit') : null, chunk) } })
    const transfer = pipeline(child.stdout, limit, createWriteStream(temporary))
    try {
      await Promise.all([transfer, exited])
      if (!bytes) throw new Error('Archive media file is empty or missing')
      await rename(temporary, path)
      return path
    } catch (error) { child.kill(); await Promise.allSettled([transfer, exited]); throw error }
    finally { clearTimeout(timer); child.kill(); await rm(temporary, { force: true }).catch(() => undefined) }
  })()
  preparing.set(path, task)
  try { return await task } finally { preparing.delete(path) }
}

export function mediaRange(header: string | undefined, size: number): { start: number, end: number } | undefined {
  if (!header) return
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || (!match[1] && !match[2])) throw new Error('Invalid media range')
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) throw new Error('Invalid media range')
  return { start, end }
}

export async function serveStoredMedia(event: H3Event, stored: string) {
  const reference = storedMediaReference(stored)
  const media = readerMedia(reference.entry || reference.path)
  if (!media || media.mediaType === 'image') throw createError({ statusCode: 400, statusMessage: 'Not a playable media file' })
  if ((await baiduSettings()).cdn) return redirectToBaidu(event, await storedCdnUrl(stored, false))
  return serveLocalFile(event, await playableMediaPath(stored), media.contentType)
}

export async function serveLocalFile(event: H3Event, path: string, contentType: string) {
  const file = await stat(path)
  setHeader(event, 'content-type', contentType)
  setHeader(event, 'accept-ranges', 'bytes')
  setHeader(event, 'cache-control', 'private, max-age=3600')
  let range: ReturnType<typeof mediaRange>
  try { range = mediaRange(getHeader(event, 'range'), file.size) }
  catch {
    setResponseStatus(event, 416); setHeader(event, 'content-range', `bytes */${file.size}`)
    return ''
  }
  if (range) { setResponseStatus(event, 206); setHeader(event, 'content-range', `bytes ${range.start}-${range.end}/${file.size}`) }
  setHeader(event, 'content-length', range ? range.end - range.start + 1 : file.size)
  if (event.method === 'HEAD') return ''
  return sendStream(event, createReadStream(path, range || {}))
}
