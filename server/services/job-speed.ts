import type { EstimateRow, Runtime } from './job-projection'

type Sample = { time:number, done:number }
const tracks = new Map<string, { attempt:number, points:Sample[] }>()
export function pruneSamples(ids:Set<string>) {
  for (const id of tracks.keys()) if (!ids.has(id)) tracks.delete(id)
}

// Chapters and pages have their own completion times. Other workers expose
// totals in units such as KB or thousandths of a torrent. Sample the deltas,
// including after a resume, instead of crediting the new attempt for old work.
export function observe(row: EstimateRow, now:number, completions:number[] = []) {
  if (!row.started || row.total <= 1) return
  let track = tracks.get(row.id)
  if (!track || track.attempt !== row.started || track.points.at(-1)!.done > row.progress) {
    track = { attempt:row.started, points:[{ time:now, done:row.progress }] }
    tracks.set(row.id,track)
  }
  const points = track.points
  if (points.at(-1)!.done < row.progress) points.push({ time:now, done:row.progress })
  while (points.length > 32 || (points.length > 2 && points[1]!.time < now-120_000)) points.shift()

  const first = points[0]!, last = points.at(-1)!
  const samples = completions.filter(time => time >= row.started && time <= now)
  const latest = samples[0] ?? last.time
  let unitMs = 0
  if (samples.length >= 3 && latest > samples.at(-1)!) {
    unitMs = (latest - samples.at(-1)!) / (samples.length - 1)
  } else if (last.done > first.done && last.time > first.time) {
    unitMs = (last.time - first.time) / (last.done - first.done)
  } else if (row.attempts === 1 && row.progress > 0 && row.type !== 'SCRAPE_CHAPTERS' && row.type !== 'DOWNLOAD_MANGA') {
    unitMs = (last.time - row.started) / row.progress
  }
  return { unitMs, age: Math.max(0,now-latest) }
}

export function runtimeFor(row:EstimateRow, now:number, historical:number|undefined, minUnit:number,
  observation?:ReturnType<typeof observe>): Runtime {
  const active = row.status === 'RUNNING'
  const remaining = row.total - row.progress
  if (row.total > 0 && remaining <= 0 && active) return {ms:null, basis:'finishing'}
  const live = observation?.unitMs || 0
  const unitMs = Math.max(minUnit, live || historical || 0)
  const age = observation?.age || 0
  if (age > Math.max(60_000, unitMs * 5)) return {ms:null, basis:'stalled'}
  if (live && remaining > 0) return {ms:Math.max(1000,unitMs * remaining - age), basis:'live',unitMs}
  // A completed torrent stores page count, while progress during the transfer
  // is measured out of 1000. For it and single-step jobs use whole-job timing.
  const wholeJob = row.type === 'DOWNLOAD_TORRENT' || row.type === 'RECONCILE_DICTIONARY'
  if (!unitMs || (!wholeJob && row.total < 1)) return {ms:null,basis:'measuring'}
  const elapsed = active && row.started ? Math.max(0,now-row.started) : 0
  const amount = wholeJob ? 1 : Math.max(1,remaining)
  const ms = amount * unitMs - (wholeJob || row.total === 1 ? elapsed : 0)
  if (ms <= 0) return {ms:null, basis:'measuring'}
  return {ms, basis: minUnit && unitMs===minUnit ? 'pacing' : 'history', unitMs}
}
