import { galleryBatchSize, galleryPreview, streamPreviews } from './gallery-thumbnails'

// Native lazy loading can start several screens early. Admit only visible
// tiles. For HTTP/1.x keep a connection free even when every preview stalls.
type Tile = {
  target: Element
  start: (image?: Blob | null) => void
  cancel: () => boolean
  preview?: ReturnType<typeof galleryPreview>
  flight?: Flight
  pending?: boolean
}
type Flight = { members: Set<Tile>, controller?: AbortController }
const tiles = new Map<Element, Tile>()
const waiting = new Set<Tile>()
const active = new Set<Flight>()
let observer: IntersectionObserver | undefined
let multiplexed = false

function release(tile: Tile) {
  const flight = tile.flight
  if (!flight) return
  tile.flight = undefined
  tile.pending = false
  flight.members.delete(tile)
  if (!flight.members.size) {
    flight.controller?.abort()
    active.delete(flight)
    queueMicrotask(startVisible)
  }
}

function startVisible() {
  for (const tile of waiting) {
    if (!multiplexed && active.size >= 5) break
    waiting.delete(tile)
    if (!tile.target.isConnected) continue
    const batch = [tile]
    const path = tile.preview?.path
    if (path) {
      for (const other of waiting) {
        if (other.preview?.path !== path || !other.target.isConnected) continue
        waiting.delete(other)
        batch.push(other)
        if (batch.length === galleryBatchSize) break
      }
    }
    const flight: Flight = { members: new Set(batch) }
    active.add(flight)
    for (const item of batch) item.flight = flight
    if (!path || batch.length === 1) {
      tile.start()
      continue
    }
    const controller = flight.controller = new AbortController()
    for (const item of batch) item.pending = true
    void streamPreviews(path, batch.map(item => item.preview!.position), controller.signal, (index, image) => {
      const item = batch[index]!
      if (item.flight !== flight) return // scrolled away or recycled
      item.pending = false
      item.start(image)
    }).catch(() => {
      // A redirect-only provider, older host, or broken stream must not
      // repeat images that have already arrived or restart hidden tiles.
      for (const item of batch) {
        if (item.flight !== flight || !item.pending) continue
        release(item)
        item.preview = undefined
        waiting.add(item)
      }
      startVisible()
    })
  }
}

function intersections(entries: IntersectionObserverEntry[]) {
  for (const { target, isIntersecting, intersectionRect } of entries) {
    const tile = tiles.get(target)
    if (!tile) continue
    if (isIntersecting && intersectionRect.width > 0 && intersectionRect.height > 0) {
      if (!tile.flight) waiting.add(tile)
    } else {
      waiting.delete(tile)
      // A native image can keep transferring after its element disappears in
      // WebKit. Retain its slot until it loads if it can't be aborted.
      if (tile.flight && (tile.pending || tile.cancel())) release(tile)
    }
  }
  startVisible()
}

export function observeThumbnail(target: Element, start: Tile['start'], cancel: Tile['cancel'], url = '') {
  if (!window.IntersectionObserver) {
    start() // Fall back to the image's native loading="lazy".
    return () => {}
  }
  if (!observer) {
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    multiplexed = /^h[23](?:-|$)/.test(navigation?.nextHopProtocol || '')
    // Crossing from touching the scroll panel's edge into a visible pixel
    // must trigger a second notification.
    observer = new IntersectionObserver(intersections, { threshold: [0, 0.00001] })
  }
  const tile: Tile = { target, start, cancel, preview: multiplexed ? undefined : galleryPreview(url) }
  tiles.set(target, tile)
  observer.observe(target)
  return () => {
    observer?.unobserve(target)
    tiles.delete(target)
    waiting.delete(tile)
    release(tile)
    if (!tiles.size) {
      observer?.disconnect()
      observer = undefined
    }
  }
}
