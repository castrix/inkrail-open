import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { getDownloadSettings } from './download-settings'
import { jobFailure } from './job-error'

export function transferFailure(source: string, error: unknown, item?: string) {
  const failure = jobFailure(error)
  const e = error as { statusCode?: number, code?: string, data?: { code?: string, origin?: string, retryAt?: number } } | undefined
  if (!isBridgeSource(source) && (e?.statusCode === 429 || (e?.data?.code || e?.code) === 'RATE_LIMITED')) {
    const cause = e?.data?.origin === 'cooldown' ? 'Inkrail held this request during the source cooldown.'
      : e?.statusCode === 429 ? 'Source returned HTTP 429 (too many requests).' : 'Source reported a rate limit.'
    const retryAt = new Date(e?.data?.retryAt ?? NaN)
    const wait = Number.isFinite(retryAt.getTime())
      ? 'Cooldown until ' + retryAt.toLocaleString('en-GB', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', second:'2-digit', timeZone:'Asia/Jakarta' }) + ' WIB.'
      : 'Resume after the cooldown.'
    return { status:'RATE_LIMITED', completedAt:null, error:(item ? item + ' · ' : '') + cause + ' ' + wait }
  }
  return failure
}

// Probe the first item alone. This preserves the first-page cover and avoids
// fanning out a challenge from a source that requires verification.
export async function downloadBatch<T>(source: string, items: T[], width: number,
  run: (item: T, index: number) => Promise<void>) {
  if (!items.length) return
  await run(items[0]!, 0)
  if (items.length === 1) return
  let next = 1
  let stopped = false
  let failure: unknown
  const serial = isBridgeSource(source) || (await getDownloadSettings(source)).rateLimit
  async function consume(lane: number) {
    try {
      while (!stopped && next < items.length) {
        // Switching pacing back on also retires extra lanes on a running job.
        if (lane && (await getDownloadSettings(source)).rateLimit) return
        if (stopped || next >= items.length) return
        const index = next++
        await run(items[index]!, index)
      }
    } catch (error) {
      if (!stopped) failure = error
      stopped = true
    }
  }
  // A paused job is only visible after all in-flight writes have settled.
  await Promise.all(Array.from({ length:serial ? 1 : Math.min(width,items.length-1) }, (_,i) => consume(i)))
  if (stopped) throw failure
}
