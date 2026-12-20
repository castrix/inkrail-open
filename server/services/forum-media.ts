import { Readable } from 'node:stream'
import { z } from 'zod'
import type { H3Event } from 'h3'
import { invokeSource, sourceManifest } from '~/server/services/extensions'
import { mediaRange } from '~/server/services/reader-media'
import { rasterContentType } from '~/shared/utils/raster-format'
import { imageAccessReasons, type ImageAccess, type ForumAsset } from '~/shared/utils/forum'

const chunk = 2 * 1024 * 1024
// A source returns each requested range as one buffer. Deliver the MP4
// header and first frames early, then grow to full throughput. Short,
// explicitly bounded requests still take a single round trip.
const opening = 192 * 1024
const followUp = 512 * 1024
type Transfer = ForumAsset | {kind:'image_error'; reason:ImageAccess}
const inflight = new Map<string, Promise<Transfer | undefined>>()
const video = /^video\/(?:mp4|webm|quicktime|ogg)$/
const audio = /^audio\/(?:mpeg|mp4|aac|wav|webm|ogg|flac)$/

// Coalesce simultaneous requests only. No watch-list data, video fragments or
// owner images are retained on disk or in Inkrail's public cover cache.
export function forumTransfer(source: string, token: string, start: number, end: number) {
  const key = [source, token, start, end].join(':')
  let pending = inflight.get(key)
  if (!pending) {
    pending = invokeSource(source, 'threads', { action:'media', token, start, end })
      .then((r):Transfer|undefined => {
        if (r?.status==='ok') return r.media
        const reason=imageAccessReasons.find(key=>key===r?.imageAccess)
        if (reason) return {kind:'image_error',reason}
      }).catch(() => undefined)
      .finally(() => inflight.delete(key))
    inflight.set(key, pending)
  }
  return pending
}

function fragment(part: Transfer | undefined, from: number, to: number, type: string, total: number) {
  if (!part || part.kind==='image_error' || part.type !== type || part.total !== total || part.start !== from || typeof part.base64 !== 'string' ||
      part.base64.length > 3 * 1024 * 1024) return
  const data = Buffer.from(part.base64, 'base64')
  if (data.length > 0 && data.length <= Math.min(chunk, to - from + 1)) return data
}

export async function serveForumMedia(event:H3Event, source:string, token:string, playbackOnly = false) {
  const manifest = z.string().uuid().safeParse(token).success ? await sourceManifest(source).catch(() => null) : null
  const read = manifest?.mediaType === 'FORUM' && manifest.capabilities.includes('threads')
    ? (start: number, end: number) => forumTransfer(source, token, start, end) : undefined
  return serveSourceMedia(event, read, playbackOnly)
}

// Native video sources and forum attachments share bounded range handling.
export async function serveSourceMedia(event: H3Event, read?: (start: number, end: number) => Promise<Transfer | undefined>, playbackOnly = false) {
  setHeader(event, 'cache-control', 'private, no-store, no-transform')
  setHeader(event, 'x-content-type-options', 'nosniff')
  setHeader(event, 'cross-origin-resource-policy', 'same-origin')
  setHeader(event, 'content-security-policy', "default-src 'none'; sandbox")
  const fail = (code = 404) => { setResponseStatus(event, code); return '' }
  if (event.method !== 'GET' && event.method !== 'HEAD') return fail(405)
  if (!read) return fail()
  const range = getHeader(event, 'range')
  let initial: ReturnType<typeof mediaRange>
  try { initial = mediaRange(range, Number.MAX_SAFE_INTEGER) } catch { return fail(416) }
  const suffix = range?.startsWith('bytes=-')
  const start = suffix ? 0 : initial?.start || 0
  const length = initial ? initial.end - start + 1 : Infinity
  const end = suffix || event.method === 'HEAD' ? start : start + (length <= followUp ? length : opening) - 1
  const first = await read(start, end)
  if (first?.kind==='image_error') {
    if (playbackOnly) return fail()
    setHeader(event,'x-inkrail-image-access',first.reason)
    return fail(first.reason==='rate_limited'?429:first.reason==='missing'?404:first.reason==='unavailable'?502:403)
  }
  if (!first || typeof first.base64 !== 'string') return fail()
  if (first.kind === 'image' || first.kind === 'thumb') {
    const cap = (first.kind==='thumb' ? 16 : 25) * 1024 * 1024
    if (playbackOnly || !first.base64 || first.base64.length > Math.ceil(cap/3)*4) return fail()
    let bytes: Buffer = Buffer.from(first.base64, 'base64')
    let mime = rasterContentType(bytes, '')
    if (!mime || bytes.length > cap) return fail()
    if (first.kind === 'thumb') {
      try {
        const sharp = (await import('sharp')).default
        bytes = await sharp(bytes, { limitInputPixels: 48000000 }).rotate().resize(168,126, {fit:'cover', withoutEnlargement:true})
          .webp({quality:80}).toBuffer()
        mime = 'image/webp'
      } catch { return fail() }
    }
    setHeader(event, 'content-type', mime)
    setHeader(event, 'content-length', bytes.length)
    return event.method === 'HEAD' ? '' : bytes
  }
  const type = first.type || '', total = first.total || 0
  if (!Number.isSafeInteger(total) || total <= 0 ||
      !(first.kind === 'audio' && audio.test(type) || first.kind === 'video' && video.test(type))) return fail()
  let requested: ReturnType<typeof mediaRange>
  try { requested = mediaRange(range, total) } catch {
    setHeader(event,'content-range','bytes */' + total)
    return fail(416)
  }
  const from = requested?.start ?? 0, to = requested?.end ?? total - 1
  const firstBytes = fragment(first, start, Math.min(total - 1, end), type, total)
  if (!firstBytes) return fail()
  setHeader(event, 'content-type', type)
  setHeader(event, 'content-length', to - from + 1)
  setHeader(event, 'accept-ranges', 'bytes')
  if (requested) {
    setResponseStatus(event, 206)
    setHeader(event,'content-range', 'bytes ' + from + '-' + to + '/' + total)
  }
  if (event.method === 'HEAD') return ''
  async function* pieces() {
    let offset = from
    if (offset === start && firstBytes) {
      yield firstBytes
      offset += firstBytes.length
    }
    while (offset <= to && !event.node.res.destroyed) {
      const size = offset - from < followUp ? followUp : chunk
      const last = Math.min(to, offset + size - 1)
      const data = fragment(await read!(offset, last), offset, last, type, total)
      if (!data) throw new Error('Source media interrupted')
      yield data
      offset += data.length
    }
  }
  return sendStream(event, Readable.from(pieces(), {objectMode:false}))
}
