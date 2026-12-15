import type { CdnProbe } from './read-speed-test'

export type ReadTarget = 'cdn' | 'inkrail'
export type SpeedMode = 'compare' | ReadTarget
export type Comparison = {
  provider: CdnProbe['provider']
  cdn: number
  inkrail: number
  cdnPing?: number
  inkrailPing?: number
  testedAt: number
}
type Delivery = {
  provider: CdnProbe['provider']
  cdn: boolean
  setup?: { importing: boolean }
  mount?: { mode: string } | null
}

// A small difference can simply be a fluctuation between the two reads.
export const closePercent = 5
export function compareReads(pair: Comparison, delivery?: Delivery | null) {
  const faster: ReadTarget = pair.cdn > pair.inkrail ? 'cdn' : 'inkrail'
  const ratio = Math.max(pair.cdn, pair.inkrail) / Math.min(pair.cdn, pair.inkrail)
  const close = ratio < 1 + closePercent / 100
  function advice(): 'unknown' | 'changed' | 'close' | 'current' | 'stream' | 'importing' | 'enable' | 'disable' {
    if (!delivery) return 'unknown'
    if (delivery.provider !== pair.provider) return 'changed'
    if (close) return 'close'
    if (delivery.cdn === (faster === 'cdn')) return 'current'
    if (delivery.mount?.mode === 'stream') return 'stream'
    if (delivery.setup?.importing) return 'importing'
    return faster === 'cdn' ? 'enable' : 'disable'
  }
  return { faster, ratio, close, action: advice() } as const
}

// Keep only paired, completed results on this browser. Old asymmetric tests,
// unfinished reads and signed sample URLs are never used in a recommendation.
export function readHistory(raw: string | null): Comparison[] {
  try {
    const rows = JSON.parse(raw ?? '[]')
    if (!Array.isArray(rows)) return []
    return rows.filter(row => row && (row.provider === 'r2' || row.provider === 'baidu') &&
      [row.cdn, row.inkrail, row.testedAt].every(n => Number.isFinite(n) && n > 0) &&
      Number.isFinite(new Date(row.testedAt).getTime())
    ).slice(0, 5).map(({ provider, cdn, inkrail, testedAt, cdnPing, inkrailPing }) => ({
      provider, cdn, inkrail, testedAt,
      ...(Number.isFinite(cdnPing) && cdnPing >= 0 ? { cdnPing } : {}),
      ...(Number.isFinite(inkrailPing) && inkrailPing >= 0 ? { inkrailPing } : {})
    }))
  } catch { return [] }
}
