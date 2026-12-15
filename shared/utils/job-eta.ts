export type JobEstimate = {
  finishAt: number | null
  basis: 'live' | 'history' | 'pacing' | 'measuring' | 'paused' | 'finishing' | 'stalled'
  unitMs?: number
}
export type QueueEstimate = {
  asOf: number
  finishAt: number | null
  timed: number
  measuring: number
  blocked: number
}

const time = new Intl.DateTimeFormat('en-GB',{ hour:'2-digit', minute:'2-digit', timeZone:'Asia/Jakarta' })
const day = new Intl.DateTimeFormat('en-GB',{ day:'numeric', month:'short', timeZone:'Asia/Jakarta' })

export function remainingTime(finishAt: number, now: number) {
  const seconds = Math.ceil((finishAt - now) / 1000)
  if (seconds <= 0) return 'Updating…'
  if (seconds < 60) return seconds + 's'
  const hours = Math.floor(seconds / 3600)
  if (hours >= 24) return Math.floor(hours / 24) + 'd ' + (hours % 24) + 'h'
  const minutes = String(Math.floor(seconds / 60) % 60).padStart(hours ? 2 : 1,'0')
  return (hours ? hours + 'h ' : '') + minutes + 'm ' + String(seconds % 60).padStart(2,'0') + 's'
}
export function finishTime(finishAt: number, now: number) {
  const date = day.format(finishAt)
  return (date === day.format(now) ? '' : date + ' · ') + time.format(finishAt) + ' WIB'
}
