import { afterEach, expect, it, vi } from 'vitest'
import { observeThumbnail } from '../shared/utils/thumbnail-viewport'

afterEach(() => vi.unstubAllGlobals())

function observe(count: number, protocol: string) {
  let update!: (entries: IntersectionObserverEntry[]) => void
  const observed = vi.fn(), disconnect = vi.fn()
  class Observer {
    constructor(callback: typeof update) { update = callback }
    observe = observed
    unobserve = vi.fn()
    disconnect = disconnect
  }
  vi.stubGlobal('window', { IntersectionObserver: Observer })
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('performance', { getEntriesByType: () => [{ nextHopProtocol: protocol }] })
  const cells = Array.from({ length: count }, () => ({ isConnected: true } as Element))
  const started: number[] = []
  const stops = cells.map((cell, i) => observeThumbnail(cell, () => started.push(i), () => i !== 0))
  const entry = (n: number, height: number) => ({
    target: cells[n], isIntersecting: height >= 0, intersectionRect: { height, width: 20 }
  } as IntersectionObserverEntry)
  return { started, observed, disconnect, stops, update, entry }
}

it('leaves an HTTP/1 socket for navigation, drops hidden tiles, and keeps an unfinished native image in its slot', async () => {
  const { started, observed, disconnect, stops, update, entry } = observe(9, 'http/1.1')
  try {
    expect(observed).toHaveBeenCalledTimes(9)
    expect(started).toEqual([])
    update([entry(8, 0), ...[0, 1, 2, 3, 4, 5, 6, 7].map(i => entry(i, 10))])
    expect(started).toEqual([0, 1, 2, 3, 4])
    // 0 is a native image that cannot be canceled. 5 leaves before its turn.
    update([entry(0, -1), entry(1, -1), entry(5, -1)])
    expect(started).toEqual([0, 1, 2, 3, 4, 6])
    stops[0]!()
    await Promise.resolve()
    expect(started).toEqual([0, 1, 2, 3, 4, 6, 7])
    update([entry(2, 9), entry(4, 8), entry(6, 5), entry(8, 1)])
    stops[8]!()
    stops[2]!()
    await Promise.resolve()
    expect(started).toEqual([0, 1, 2, 3, 4, 6, 7])
  } finally {
    for (const i of [1, 3, 4, 5, 6, 7]) stops[i]!()
  }
  expect(disconnect).toHaveBeenCalledOnce()
})

it.each(['h2', 'h3', 'h3-29'])('starts all visible images on %s', protocol => {
  const { started, stops, update, entry } = observe(22, protocol)
  try {
    const visible = Array.from({ length: 21 }, (_, i) => i)
    update([...visible.map(i => entry(i, 5)), entry(21, 0)])
    expect(started).toEqual(visible)
  } finally {
    for (const stop of stops) stop()
  }
})
