import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { FileRanges } from './file-ranges'

// Plan parts deterministically so a read-only audit can reproduce R2's ETag.
// The 64 MiB parts also keep a retry of a large ZIP bounded.
export const MULTIPART_THRESHOLD = 4 * 1024 ** 3
export const PART_BYTES = 64 * 1024 ** 2

export async function blobDigest(body: Blob) {
  const hash = createHash('md5')
  const reader = body.stream().getReader()
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      hash.update(chunk.value)
    }
  } finally { reader.releaseLock() }
  return hash.digest('hex')
}

export type MultipartSource = Blob | FileRanges

export async function multipartDigests(body: MultipartSource, partBytes = PART_BYTES) {
  if (!body.size || partBytes < 5 * 1024 ** 2 || !Number.isSafeInteger(partBytes) ||
      partBytes > 4 * 1024 ** 3 || Math.ceil(body.size / partBytes) > 10000) throw new RangeError('Invalid part size')
  const parts: string[] = []
  const hash = createHash('md5')
  for (let start = 0; start < body.size; start += partBytes) {
    const md5 = body instanceof Blob
      ? await blobDigest(body.slice(start, start + partBytes))
      : createHash('md5').update(await body.read(start, partBytes)).digest('hex')
    parts.push(md5)
    hash.update(Buffer.from(md5, 'hex'))
  }
  return { md5: hash.digest('hex') + '-' + parts.length, parts, partBytes }
}

type Plan = Awaited<ReturnType<typeof multipartDigests>>
type Request = (url: string, init: RequestInit) => Promise<Response>

export async function sendParts(request: Request, url: string, body: MultipartSource, type: string, plan: Plan) {
  const init = await request(url + '?uploads=', {
    method: 'POST', headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=900' }
  })
  const id = (await init.text()).match(/<UploadId>([^<]+)<\/UploadId>/)?.[1]
  if (!id) return false
  const session = url + '?uploadId=' + encodeURIComponent(id)
  let committed = false
  try {
    const tags: string[] = []
    for (const [index, md5] of plan.parts.entries()) {
      const start = index * plan.partBytes
      const slice = body instanceof Blob
        ? body.slice(start, start + plan.partBytes)
        : new Blob([await body.read(start, plan.partBytes)])
      const number = index + 1
      for (let attempt = 0; ; attempt++) {
        try {
          const part = await request(session + '&partNumber=' + number, {
            method: 'PUT', body: slice, signal: AbortSignal.timeout(60_000 + Math.ceil(slice.size / 512)),
            headers: { 'Content-MD5': Buffer.from(md5, 'hex').toString('base64') }
          })
          await part.body?.cancel()
          if (part.headers.get('etag')?.replaceAll('"', '') !== md5) return false
          tags.push('<Part><PartNumber>' + number + '</PartNumber><ETag>"' + md5 + '"</ETag></Part>')
          break
        } catch (cause) {
          if (attempt >= 3 || !['rate', 'unavailable'].includes(String((cause as {code?: string}).code))) throw cause
          await delay(1200 * 2 ** attempt)
        }
      }
    }
    const complete = await request(session, {
      method: 'POST', headers: { 'Content-Type': 'application/xml' },
      body: '<CompleteMultipartUpload>' + tags.join('') + '</CompleteMultipartUpload>'
    })
    // S3 can return a 200 with an embedded error during final assembly.
    const xml = await complete.text()
    const etag = xml.match(/<ETag>([^<]+)<\/ETag>/)?.[1]?.replace(/&quot;|"/g, '')
    committed = xml.includes('<CompleteMultipartUploadResult') && etag === plan.md5
    return committed
  } finally {
    // Abort only this unfinished upload, never an object or an earlier version.
    if (!committed) await request(session, { method: 'DELETE' }).then(r => r.body?.cancel()).catch(() => {})
  }
}
