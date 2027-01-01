import type { R2Client } from '../server/services/r2-client'
import { R2_READ_SAMPLE } from '../server/services/r2-key'

function allows(value: string | null, token: string) {
  return value?.split(',').some(item => item.trim() === '*' || item.trim().toLowerCase() === token)
}

// Node can read a 206 even if the browser cannot. Check the actual origin and
// header visibility as well as the bytes. Never create a sample or sign a book.
export async function checkR2Origin(client: Pick<R2Client, 'sign'>, address: string) {
  const url = URL.parse(address)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return { ok: false, problem: 'Supply an HTTP or HTTPS Inkrail address without credentials.' }
  }
  const { origin } = url
  const fail = (problem: string) => ({ ok: false, origin, problem })
  const signed = await client.sign(R2_READ_SAMPLE.key, 120)
  const options = { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15000) } as const
  const allowsOrigin = (headers: Headers) => [origin, '*'].includes(headers.get('access-control-allow-origin') || '')
  let read: Response | undefined
  try {
    const preflight = await fetch(signed, {
      ...options, method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range' }
    })
    await preflight.body?.cancel()
    if (!preflight.ok || !allowsOrigin(preflight.headers) ||
        !allows(preflight.headers.get('access-control-allow-methods'), 'get') ||
        !allows(preflight.headers.get('access-control-allow-headers'), 'range')) {
      return fail('Check the R2 CORS rule for this exact origin, GET and the Range header (preflight HTTP ' + preflight.status + ').')
    }
    read = await fetch(signed, { ...options, headers: { Origin: origin, Range: 'bytes=0-0' } })
    if (read.status === 404) return fail('Run the R2 speed test once to prepare the private sample.')
    if (read.status !== 206) return fail('R2 range request returned HTTP ' + read.status + '.')
    if (!allowsOrigin(read.headers)) return fail('Add this exact origin to AllowedOrigins in the R2 CORS rule.')
    if (!allows(read.headers.get('access-control-expose-headers'), 'content-range')) {
      return fail('Add Content-Range to ExposeHeaders in the R2 CORS rule.')
    }
    if (read.headers.get('content-range') !== 'bytes 0-0/' + R2_READ_SAMPLE.bytes ||
        (await read.arrayBuffer()).byteLength !== 1) return fail('Unexpected R2 sample range or size.')
    return { ok: true, origin, preflight: preflight.status, read: read.status, bytes: 1 }
  } catch {
    // Fetch errors can include the signed URL.
    return fail(options.signal.aborted ? 'R2 did not respond in time.' : 'Could not complete the request to R2.')
  } finally {
    if (read && !read.bodyUsed) await read.body?.cancel().catch(() => {})
  }
}
