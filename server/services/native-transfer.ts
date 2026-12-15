import { isBridgeSource } from '../../shared/utils/tachiyomi'

// Workers use separate processes. Bound the combination of their download
// batches here, on the one host that owns the native source runners. Foreground
// page views, covers and extension-bridge requests never join this queue.
type Ticket = {
  source: string
  limit: number
  start: () => void
  reject: (reason: unknown) => void
}
const queue: Ticket[] = []
const active = new Map<string, number>()
const cooldowns = new Map<string, number>()
const totalSlots = 12
let busy = 0

// A queued request held on this PC never reached the source. Preserve the
// distinction across the worker boundary, including for other jobs in line.
function rateLimit(origin: 'source' | 'cooldown', retryAt: number) {
  return Object.assign(new Error(origin === 'source' ? 'Source returned HTTP 429' : 'Source cooldown in effect'), {
    statusCode: 429, data: { code:'RATE_LIMITED', origin, retryAt, retryAfterMs: Math.max(0, retryAt - Date.now()) }
  })
}

function dispatch() {
  while (busy < totalSlots && queue.length) {
    const index = queue.findIndex(t => (active.get(t.source) || 0) < t.limit)
    if (index === -1) return
    const ticket = queue.splice(index, 1)[0]!
    active.set(ticket.source, (active.get(ticket.source) || 0) + 1)
    busy++
    ticket.start()
  }
}

export async function withNativeTransfer<T>(
  source: string, method: string, purpose: string | undefined, run: () => Promise<T>,
  disconnected: () => boolean = () => false
): Promise<T> {
  if (isBridgeSource(source) || !(method === 'chapter' || (method === 'asset' && purpose === 'download'))) return run()
  const until = cooldowns.get(source)
  if (until && until > Date.now()) throw rateLimit('cooldown', until)
  if (until) cooldowns.delete(source)
  await new Promise<void>((start, reject) => {
    queue.push({ source, limit: method === 'chapter' ? 3 : 4, start, reject })
    dispatch()
  })
  try {
    if (disconnected()) throw new Error('Download worker disconnected')
    return await run()
  } catch (error: any) {
    let limitUntil = 0
    if (error?.statusCode === 429) {
      const delay = Number(error?.data?.retryAfterMs)
      const until = Date.now() + (Number.isFinite(delay) && delay > 0 ? delay : 60_000)
      limitUntil = Math.max(cooldowns.get(source) || 0, until)
      cooldowns.set(source, limitUntil)
    }
    if (error?.statusCode === 429 || ['WAITING_FOR_ACCESS', 'SOURCE_UNAVAILABLE', 'RATE_LIMITED'].includes(error?.data?.code || error?.code)) {
      // Don't send requests that were waiting behind a publisher challenge.
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i]!.source === source) queue.splice(i, 1)[0]!.reject(limitUntil ? rateLimit('cooldown', limitUntil) : error)
      }
    }
    throw limitUntil ? rateLimit('source', limitUntil) : error
  } finally {
    busy--
    const left = active.get(source)! - 1
    if (left) active.set(source, left)
    else active.delete(source)
    dispatch()
  }
}
