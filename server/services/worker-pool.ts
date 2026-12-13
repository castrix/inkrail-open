import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { availableParallelism, cpus, freemem, totalmem } from 'node:os'
import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { createError } from 'h3'
import { dataRoot } from './storage'
import { workerDemand } from './worker-demand'
import { routeUnstaffedTorrents } from './torrent-fallback'
import { defaultDynamic, differentModes, downloadKinds, dynamicIdleSeconds, dynamicLimit,
  workerBudget, workerCounts, workerDefaults, workerKinds, workerTargets, workerTotal,
  type DownloadKind, type WorkerCounts, type WorkerKind, type WorkerSnapshot } from '../../shared/utils/worker-capacity'

const count = z.number().int().nonnegative().safe()
export const planSchema = z.object({ novel: count, manga: count, translation: count, torrent: count, archive: count, image: count }).strict()
export const dynamicSchema = z.array(z.enum(downloadKinds)).max(downloadKinds.length).refine(kinds => new Set(kinds).size === kinds.length)
const settingsSchema = planSchema.extend({ dynamic: dynamicSchema.optional() })
const MiB = 1024 * 1024
function cpuTimes() {
  const times = cpus().map(cpu => cpu.times)
  return {
    total: times.reduce((sum, cpu) => sum + cpu.user + cpu.sys + cpu.nice + cpu.idle + cpu.irq, 0),
    idle: times.reduce((sum, cpu) => sum + cpu.idle, 0)
  }
}
type Slot = { child: ChildProcess, kind: WorkerKind, ready: boolean, busy: boolean, draining: boolean, rss: number, idleSince: number }

export class WorkerPool {
  private readonly slots = new Set<Slot>()
  private readonly file = resolve(dataRoot(), 'settings', 'workers.json')
  private readonly downloadsOnly = process.env.INKRAIL_DOWNLOAD_WORKERS_ONLY === 'true'
  readonly managed = process.env.INKRAIL_DISABLE_BACKGROUND_JOBS !== 'true' || this.downloadsOnly
  private readonly config = workerDefaults(this.downloadsOnly, process.env.INKRAIL_ENABLE_TRANSLATION === 'true', process.env.TRANSLATION_WORKER_CONCURRENCY)
  private desired = workerCounts()
  private dynamic: DownloadKind[] = []
  private demand = workerCounts()
  private target = workerCounts()
  private checking = false
  private demandWarning = ''
  private defaults = workerCounts()
  private cpu = cpuTimes()
  private cpuPercent: number | null = null
  private timer?: ReturnType<typeof setInterval>
  private closing = false
  private warning = ''
  private writing = false
  private readonly retryAt = new Map<WorkerKind, number>()

  async start() {
    const limit = this.snapshot().budget.limit
    this.defaults = this.fit(this.config.defaults, limit)
    this.desired = { ...this.defaults }
    this.dynamic = defaultDynamic(this.config.enabled, this.desired)
    try {
      // Counts-only files predate automatic downloads. Keep zero queues paused
      // and remember every nonzero manual setting for when Auto is turned off.
      const { dynamic, ...saved } = settingsSchema.parse(JSON.parse(await readFile(this.file, 'utf8')))
      this.desired = this.fit(saved, limit)
      this.dynamic = dynamic?.filter(kind => this.config.enabled.includes(kind)) ?? defaultDynamic(this.config.enabled, this.desired)
      if (workerTotal(saved) !== workerTotal(this.desired)) this.warning = 'Some saved slots are unavailable on this host.'
    } catch (error: any) {
      if (error.code !== 'ENOENT') this.warning = 'Could not read saved worker counts. Using defaults.'
    }
    if (!this.managed || this.closing) return
    await this.refreshDemand()
    if (this.closing) return
    this.timer = setInterval(() => {
      const next = cpuTimes()
      const elapsed = next.total - this.cpu.total
      if (elapsed > 0) this.cpuPercent = Math.min(100, Math.max(0, Math.round(100 * (1 - (next.idle - this.cpu.idle) / elapsed))))
      this.cpu = next
      void this.refreshDemand()
    }, 1000)
    this.timer.unref()
  }

  private fit(counts: WorkerCounts, limit: number) {
    const result = workerCounts()
    for (const kind of this.config.enabled) result[kind] = Math.min(counts[kind], limit)
    return result
  }

  private async refreshDemand() {
    if (this.checking || this.closing || !this.managed) return
    this.checking = true
    const plan = this.desired
    try {
      const maxima = { ...plan }
      const limit = this.snapshot().budget.limit
      for (const kind of this.dynamic) maxima[kind] = dynamicLimit(limit)
      // Zero live slots is normal for Auto. Only divert work when no torrent
      // slot is configured, or the last torrent process failed to start.
      const failed = this.retryAt.has('torrent') && ![...this.slots].some(slot => slot.kind === 'torrent' && slot.ready)
      if (maxima.manga && (!maxima.torrent || failed)) await routeUnstaffedTorrents()
      const next = this.dynamic.length || workerTotal(plan) > limit ? await workerDemand(maxima) : workerCounts()
      if (plan === this.desired) this.demand = next
      this.demandWarning = ''
    } catch (error) {
      if (!this.demandWarning) console.error('[inkrail worker demand]', error)
      this.demandWarning = 'Could not check the queue. Retrying automatically.'
    } finally {
      this.checking = false
    }
    this.reconcile()
  }

  snapshot(): WorkerSnapshot {
    const live = workerCounts(), busy = workerCounts(), draining = workerCounts(), starting = workerCounts()
    let largest = 0
    for (const slot of this.slots) {
      if (slot.ready) live[slot.kind]++
      else starting[slot.kind]++
      if (slot.busy) busy[slot.kind]++
      if (slot.draining) draining[slot.kind]++
      largest = Math.max(largest, slot.rss)
    }
    const budget = workerBudget({
      cpuPercent: this.cpuPercent, threads: availableParallelism(),
      freeMiB: Math.floor(freemem() / MiB), totalMiB: Math.round(totalmem() / MiB), largestWorkerMiB: Math.ceil(largest / MiB)
    }, workerTotal(live), workerTotal(busy))
    return {
      enabled: this.config.enabled, managed: this.managed, defaults: { ...this.defaults }, desired: { ...this.desired },
      target: { ...this.target }, dynamic: [...this.dynamic],
      live, busy, starting, draining, budget, warning: this.demandWarning || this.warning
    }
  }

  async update(plan: WorkerCounts, previous: WorkerCounts, modes?: { dynamic: DownloadKind[], previousDynamic: DownloadKind[] }) {
    if (!this.managed || this.closing) throw createError({ statusCode: 409, statusMessage: 'Workers are disabled on this instance' })
    if (this.writing || workerKinds.some(kind => previous[kind] !== this.desired[kind]) || (modes && differentModes(modes.previousDynamic, this.dynamic))) {
      throw createError({ statusCode: 409, statusMessage: 'Worker settings changed. Refresh and try again.' })
    }
    const limit = this.snapshot().budget.limit
    // A count edited by an older client still selects a fixed allocation.
    const dynamic = modes?.dynamic ?? this.dynamic.filter(kind => plan[kind] === this.desired[kind])
    if (workerKinds.some(kind => plan[kind] > limit || (plan[kind] && !this.config.enabled.includes(kind))) ||
        dynamic.some(kind => !this.config.enabled.includes(kind))) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid worker allocation for this host' })
    }
    this.writing = true
    try {
      const temp = this.file + '.' + randomUUID() + '.tmp'
      await mkdir(dirname(this.file), { recursive: true })
      await writeFile(temp, JSON.stringify({ ...plan, dynamic }), { mode: 0o600 })
      await rename(temp, this.file)
      this.desired = { ...plan }
      this.dynamic = [...dynamic]
      this.warning = ''
      this.reconcile()
      await this.refreshDemand()
      return this.snapshot()
    } finally { this.writing = false }
  }

  private reconcile() {
    if (this.closing || !this.managed) return
    const { budget, starting } = this.snapshot()
    this.target = workerTargets(this.desired, this.dynamic, this.demand, budget.limit)
    const present = workerCounts()
    for (const slot of this.slots) present[slot.kind]++
    const automatic = new Set<WorkerKind>(this.dynamic)
    const autoLimit = dynamicLimit(budget.limit)
    let autoLive = this.dynamic.reduce((total, kind) => total + present[kind], 0)
    const waiting = workerKinds.filter(kind => present[kind] < this.target[kind])
    const crowded = this.slots.size >= budget.limit && waiting.length > 0
    const autoCrowded = autoLive >= autoLimit && waiting.some(kind => automatic.has(kind))
    const cutoff = Date.now() - dynamicIdleSeconds * 1000
    for (const kind of this.config.enabled) {
      const slots = [...this.slots].filter(slot => slot.kind === kind && !slot.draining)
      // Release the longest-idle slots first. On demand, keep a short grace
      // period between jobs unless another queue needs the shared capacity.
      slots.sort((a, b) => Number(a.busy) - Number(b.busy) || a.idleSince - b.idleSince)
      for (const slot of slots.slice(0, Math.max(0, slots.length - this.target[kind]))) {
        if (automatic.has(kind) && !crowded && !autoCrowded &&
            (slot.busy || !slot.ready || slot.idleSince > cutoff)) continue
        slot.draining = true
        if (slot.child.connected) slot.child.send({ type: 'drain' }, () => {})
      }
    }
    const baselineRoom = Math.min(workerTotal(this.defaults) - this.slots.size, budget.warmSlots - workerTotal(starting))
    // Re-sample after each cold start if only standby slots fit.
    const pace = budget.freeMiB < budget.reservedMiB ? (workerTotal(starting) ? 0 : 1) : budget.limit
    let remaining = Math.min(pace, budget.limit - this.slots.size, Math.max(baselineRoom, budget.memorySlots - workerTotal(starting)))
    if (remaining < 1) return
    // Round robin keeps one large queue from monopolizing all available memory.
    while (remaining > 0) {
      let changed = false
      const kinds = [...this.config.enabled].sort((a, b) => present[a] - present[b])
      for (const kind of kinds) {
        if (present[kind] >= this.target[kind] || (this.retryAt.get(kind) || 0) > Date.now()) continue
        if (automatic.has(kind) && autoLive >= autoLimit) continue
        this.launch(kind)
        if (automatic.has(kind)) autoLive++
        present[kind]++
        changed = true
        if (--remaining <= 0) return
      }
      if (!changed) return
    }
  }

  private launch(kind: WorkerKind) {
    const child = spawn(process.execPath, ['--import', 'tsx', resolve('workers/worker.ts'), '--type=' + kind], {
      cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      env: { ...process.env, INKRAIL_CORE_URL: 'http://127.0.0.1:' + (process.env.PORT || 4000), INKRAIL_BROWSER_PROFILE: kind }
    })
    const slot: Slot = { child, kind, ready: false, busy: false, draining: false, rss: 0, idleSince: 0 }
    this.slots.add(slot)
    child.on('message', (msg: any) => {
      if (msg?.type !== 'worker-state') return
      slot.ready = true
      slot.busy = msg.busy === true
      slot.idleSince = slot.busy ? 0 : slot.idleSince || Date.now()
      if (Number.isFinite(msg.rss)) slot.rss = msg.rss
      this.retryAt.delete(kind)
    })
    child.on('error', error => console.error('[inkrail worker]', kind, error))
    child.once('close', code => {
      this.slots.delete(slot)
      if (this.closing) return
      if (!slot.draining) {
        this.retryAt.set(kind, Date.now() + 3500)
        console.error('[inkrail worker]', kind, 'exited', code, 'retrying')
      }
      this.reconcile()
    })
  }

  close() {
    this.closing = true
    clearInterval(this.timer)
    for (const { child } of this.slots) {
      if (child.connected) child.send({ type: 'drain' }, () => {})
    }
  }
}

const state = globalThis as typeof globalThis & { inkrailWorkerPool?: WorkerPool, inkrailWorkerBoot?: Promise<WorkerPool> }
export function startWorkers() {
  if (!state.inkrailWorkerBoot) {
    const pool = state.inkrailWorkerPool = new WorkerPool()
    state.inkrailWorkerBoot = pool.start().then(() => pool)
  }
  return state.inkrailWorkerBoot
}
export function closeWorkers() {
  state.inkrailWorkerPool?.close()
  delete state.inkrailWorkerBoot
  delete state.inkrailWorkerPool
}
