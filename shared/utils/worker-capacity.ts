export const downloadKinds = ['novel', 'manga', 'torrent', 'archive'] as const
export const agentKinds = ['translation', 'image'] as const
export const workerKinds = [...downloadKinds, ...agentKinds] as const
export type WorkerKind = typeof workerKinds[number]
export type DownloadKind = typeof downloadKinds[number]
export type WorkerCounts = Record<WorkerKind, number>
export const workerNames: Record<WorkerKind, string> = {
  novel: 'Novels', manga: 'Manga', torrent: 'Torrents', archive: 'Archives', translation: 'Translation', image: 'Character art'
}
export function workerCounts(value = 0): WorkerCounts {
  return { novel: value, manga: value, torrent: value, archive: value, translation: value, image: value }
}
export function workerTotal(counts: WorkerCounts) {
  return workerKinds.reduce((sum, key) => sum + counts[key], 0)
}
export function workerDefaults(downloadsOnly: boolean, translation: boolean, concurrency?: string) {
  const enabled: WorkerKind[] = downloadsOnly ? ['manga', 'torrent'] : ['novel', 'manga', 'torrent', 'archive']
  if (!downloadsOnly && translation) enabled.push('translation', 'image')
  const defaults = workerCounts()
  for (const kind of enabled) defaults[kind] = 1
  defaults.image = 0
  if (enabled.includes('translation')) defaults.translation = Math.max(1, Math.floor(Number(concurrency) || 2))
  return { enabled, defaults }
}

export const dynamicIdleSeconds = 10
export const dynamicPercent = 80
export function dynamicLimit(limit: number) {
  return Math.max(1, Math.floor(limit * dynamicPercent / 100))
}
export function defaultDynamic(enabled: WorkerKind[], plan: WorkerCounts) {
  return downloadKinds.filter(kind => enabled.includes(kind) && plan[kind] > 0)
}
export function differentModes(a: WorkerKind[], b: WorkerKind[]) {
  return downloadKinds.some(kind => a.includes(kind) !== b.includes(kind))
}

function shareSlots(goal: WorkerCounts, limit: number, result = workerCounts()) {
  let remaining = limit - workerTotal(result)
  while (remaining > 0) {
    let changed = false
    for (const kind of workerKinds) {
      if (result[kind] >= goal[kind]) continue
      result[kind]++
      changed = true
      if (--remaining === 0) return result
    }
    if (!changed) break
  }
  return result
}

// Manual settings stay independent. Share the automatic budget among queues
// with work, then prefer actual jobs over standby slots at the host ceiling.
export function workerTargets(manual: WorkerCounts, dynamic: WorkerKind[], demand: WorkerCounts, limit: number) {
  const automatic = workerCounts()
  for (const kind of dynamic) automatic[kind] = demand[kind]
  const goal = shareSlots(automatic, dynamicLimit(limit))
  for (const kind of workerKinds) {
    if (!dynamic.includes(kind)) goal[kind] = manual[kind]
  }
  if (workerTotal(goal) <= limit) return goal
  const needed = workerCounts()
  for (const kind of workerKinds) needed[kind] = Math.min(goal[kind], demand[kind])
  return shareSlots(goal, limit, shareSlots(needed, limit))
}

export type HostSample = {
  threads: number, totalMiB: number, freeMiB: number, cpuPercent: number | null, largestWorkerMiB: number
}

// An estimate, not a benchmark. Allow for transient image buffers and child processes.
// An idle worker's current resident size alone substantially understates its peak.
export function workerBudget(host: HostSample, live: number, busy: number) {
  const reservedMiB = Math.min(2048, Math.ceil(host.totalMiB * 0.15))
  const perWorkerMiB = Math.max(512, Math.ceil(host.largestWorkerMiB * 1.5))
  const cpuSlots = Math.floor(host.threads * (100 - (host.cpuPercent ?? 0)) / 100)
  const memorySlots = Math.floor((host.freeMiB - reservedMiB) / perWorkerMiB)
  const limit = Math.max(1, Math.min(host.threads, Math.floor((host.totalMiB - reservedMiB) / 512)))
  const estimated = Math.max(busy, Math.min(limit, Math.max(0, busy + cpuSlots), Math.max(0, live + memorySlots)))
  // Idle processes need less memory than an active download. Keep the original
  // baseline available when no extra processes would fit at peak consumption.
  // Idle Node/Prisma processes receive no image handlers or Codex server at
  // startup on a low-memory host. Add headroom to the observed resident size.
  const idleMiB = Math.max(144, Math.ceil(host.largestWorkerMiB * 1.25))
  const warmSlots = Math.floor((host.freeMiB - Math.min(768, reservedMiB)) / idleMiB)
  return { ...host, limit, estimated, reservedMiB, perWorkerMiB, memorySlots: Math.max(0, memorySlots), warmSlots: Math.max(0, warmSlots) }
}

export interface WorkerSnapshot {
  enabled: WorkerKind[]
  dynamic: DownloadKind[]
  desired: WorkerCounts
  target: WorkerCounts
  defaults: WorkerCounts
  live: WorkerCounts
  busy: WorkerCounts
  starting: WorkerCounts
  draining: WorkerCounts
  budget: ReturnType<typeof workerBudget>
  managed: boolean
  warning: string
}
