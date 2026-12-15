/** A single bounded queue; replacing the reading window cancels obsolete work. */
export class ImageQueue<T> {
  private active = new Map<string, AbortController>()
  private cache = new Map<string, T>()
  private desired: string[] = []
  private disposed = false
  constructor(private loader: (url: string, signal: AbortSignal) => Promise<T>, private done: (url: string, value?: T, error?: unknown) => void, private concurrency = 2, private capacity = 8, private release?: (value: T) => void) {}
  private evict(url: string) {
    const value = this.cache.get(url)
    if (value !== undefined) this.release?.(value)
    this.cache.delete(url)
  }
  setWindow(urls: string[]) {
    // An oversized window would evict and re-request the same pages forever.
    this.desired = [...new Set(urls)].slice(0, this.capacity)
    for (const [url, controller] of this.active) if (!this.desired.includes(url)) { controller.abort(); this.active.delete(url) }
    const current = this.desired[0]
    if (current && !this.cache.has(current) && !this.active.has(current) && this.active.size >= this.concurrency) {
      // A backwards turn or slider jump takes priority over speculative reads.
      const last = this.desired.findLast(url => this.active.has(url))
      if (last) { this.active.get(last)!.abort(); this.active.delete(last) }
    }
    for (const url of this.desired) if (this.cache.has(url)) this.done(url, this.cache.get(url))
    this.pump()
  }
  retry(url: string) { this.evict(url); this.setWindow([url, ...this.desired.filter(x => x !== url)]) }
  dispose() { this.disposed = true; for (const controller of this.active.values()) controller.abort(); this.active.clear(); for (const url of this.cache.keys()) this.evict(url); this.desired = [] }
  private pump() {
    if (this.disposed) return
    for (const url of this.desired) {
      if (this.active.size >= this.concurrency) break
      if (this.cache.has(url) || this.active.has(url)) continue
      const controller = new AbortController()
      this.active.set(url, controller)
      void this.loader(url, controller.signal).then(value => {
        if (controller.signal.aborted || this.disposed) { this.release?.(value); return }
        this.evict(url); this.cache.set(url, value)
        if (this.cache.size > this.capacity) {
          // Protect the visible page even when backtracking through a full cache.
          const obsolete = [...this.cache.keys()].find(key => !this.desired.includes(key))
          if (obsolete) this.evict(obsolete)
        }
        this.done(url, value)
      }, error => {
        if (!controller.signal.aborted && !this.disposed) {
          this.desired = this.desired.filter(x => x !== url)
          this.done(url, undefined, error)
        }
      }).finally(() => { if (this.active.get(url) === controller) this.active.delete(url); this.pump() })
    }
  }
}
