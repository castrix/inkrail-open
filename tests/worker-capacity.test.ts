import { describe, expect, it } from 'vitest'
import { defaultDynamic, differentModes, dynamicLimit, workerBudget, workerCounts, workerDefaults, workerTargets, workerTotal } from '../shared/utils/worker-capacity'
import { countDemand } from '../server/services/worker-demand'
import { dynamicSchema, planSchema } from '../server/services/worker-pool'

const host = { threads: 16, totalMiB: 16_384, freeMiB: 7_168, cpuPercent: 25, largestWorkerMiB: 180 }

describe('worker capacity and validation', () => {
  it('honors the host queues and a custom concurrency above four', () => {
    const { defaults, enabled } = workerDefaults(false, true, '7')
    expect(workerTotal(defaults)).toBe(11)
    expect(defaults.image).toBe(0)
    expect(enabled).toContain('image')
    expect(workerDefaults(true, true).enabled).toEqual(['manga', 'torrent'])
    expect(workerDefaults(false, false).enabled).not.toContain('translation')
  })

  it('separates the hardware cap from the current estimate and launch headroom', () => {
    expect(workerBudget(host, 6, 1)).toMatchObject({ limit: 16, estimated: 13, memorySlots: 10 })
    expect(workerBudget({ ...host, threads: 8 }, 6, 1).limit).toBe(8)
    const lean = workerBudget({ ...host, freeMiB: 2600 }, 0, 0)
    expect(lean.estimated).toBe(1)
    expect(lean.warmSlots).toBeGreaterThanOrEqual(6)
    const standby = workerBudget({ ...host, freeMiB: 1120, largestWorkerMiB: 90 }, 2, 0)
    expect(standby.warmSlots).toBe(2)
    expect(standby.memorySlots).toBe(0)
    expect(workerBudget({ ...host, freeMiB: 500 }, 2, 1).estimated).toBeGreaterThanOrEqual(1)
    const exhausted = workerBudget({ ...host, freeMiB: 400, cpuPercent: 100 }, 2, 0)
    expect(exhausted).toMatchObject({ estimated: 0, memorySlots: 0, warmSlots: 0 })
    expect(workerBudget({ ...host, largestWorkerMiB: 1024 }, 1, 1).memorySlots).toBe(3)
  })

  it('rejects fractional and negative workers, unknown queues and partial plans', () => {
    const { defaults } = workerDefaults(false, true)
    expect(planSchema.safeParse({ ...defaults, manga: 0 }).success).toBe(true)
    for (const value of [{ manga: 3 }, { ...defaults, torrent: -1 }, { ...defaults, other: 5 }, { ...defaults, manga: 2.5 }]) {
      expect(planSchema.safeParse(value).success).toBe(false)
    }
  })

  it('keeps only the selected agents warm and preserves previously paused downloads', () => {
    const { enabled, defaults } = workerDefaults(false, true, '2')
    const dynamic = defaultDynamic(enabled, defaults)
    expect(dynamic).toEqual(['novel', 'manga', 'torrent', 'archive'])
    expect(defaultDynamic(enabled, { ...defaults, torrent: 0 })).not.toContain('torrent')
    expect(workerTargets(defaults, dynamic, workerCounts(), 16)).toEqual({ ...workerCounts(), translation: 2 })
    expect(workerTargets({ ...defaults, image: 1 }, dynamic, workerCounts(), 16)).toEqual({ ...workerCounts(), translation: 2, image: 1 })
    expect(workerTargets(defaults, [], workerCounts(), 16)).toEqual(defaults)
    expect(differentModes(dynamic, [...dynamic].reverse())).toBe(false)
    expect(differentModes(dynamic, ['novel'])).toBe(true)
    for (const invalid of [['translation'], ['image'], ['novel', 'novel'], ['unrecognized']]) {
      expect(dynamicSchema.safeParse(invalid).success).toBe(false)
    }
  })

  it('shares 80 percent across auto queues and never reserves their maxima against fixed sliders', () => {
    expect([1, 4, 8, 16, 32].map(dynamicLimit)).toEqual([1, 3, 6, 12, 25])
    const { defaults } = workerDefaults(false, true, '2')
    const large = { ...workerCounts(), manga: 200, novel: 40 }
    const result = workerTargets(defaults, ['manga','novel'], large, 16)
    expect(result).toEqual({ ...defaults, manga: 6, novel: 6 })
    expect(workerTotal(result)).toBe(16)
    expect(workerTargets(defaults, ['manga','novel'], { ...large, novel: 0 }, 16).manga).toBe(12)
    expect(workerTargets(defaults, ['manga'], { ...large, manga: 2 }, 16)).toEqual({ ...defaults, manga: 2 })
    const crowded = workerTargets({ ...workerCounts(), translation: 16 }, ['manga'], large, 16)
    expect(crowded).toEqual({ ...workerCounts(), manga: 12, translation: 4 })
    expect(workerTotal(workerTargets(workerCounts(16), [], workerCounts(10), 16))).toBe(16)
  })

  it('does not count a title twice across download types or multiple dictionary scans', () => {
    const task = (type: string, novelId: string, jobs = 1, status = 'PENDING') => ({ type, status, novelId, jobs: BigInt(jobs) })
    const rows = [
      task('DOWNLOAD_MANGA', 'alpha', 1, 'RUNNING'),
      task('DOWNLOAD_TORRENT', 'alpha', 3),
      task('SCRAPE_CHAPTERS', 'beta', 4),
      task('SCRAPE_CHAPTERS', 'gamma', 2),
      task('EXTRACT_ENTITIES', 'beta', 8),
      task('EXTRACT_ENTITIES', 'gamma', 3),
      task('DOWNLOAD_ARCHIVE', 'archive', 2)
    ]
    expect(countDemand(rows, workerCounts(16))).toEqual({ ...workerCounts(), manga: 1, novel: 2, translation: 2, archive: 2 })
  })
})
