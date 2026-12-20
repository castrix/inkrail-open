import { onBeforeUnmount, type Ref } from 'vue'

// Delegate through the viewer, including its open native search dialog.
export function useReelTagPress(root: Ref<HTMLElement | undefined>, open: (tag: string, anchor: HTMLElement) => void) {
  let hold: { id: number; el: HTMLElement; x: number; y: number; timer: number } | undefined
  let consumed: HTMLElement | undefined
  const target = (e: Event) => (e.target as Element)?.closest<HTMLElement>('[data-reel-tag]')
  function cancel() {
    if (hold) window.clearTimeout(hold.timer)
    hold = undefined
  }
  function show(el: HTMLElement) {
    cancel()
    if (el === consumed || !el.dataset.reelTag || !root.value?.contains(el)) return
    consumed = el
    open(el.dataset.reelTag, el)
  }
  function start(e: PointerEvent) {
    cancel()
    consumed = undefined
    const el = target(e)
    if (!el || !e.isPrimary || e.button !== 0) return
    hold = { id: e.pointerId, el, x: e.clientX, y: e.clientY, timer: window.setTimeout(() => show(el), 520) }
  }
  function move(e: PointerEvent) {
    if (hold && (e.pointerId !== hold.id || Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 9)) cancel()
  }
  function context(e: MouseEvent) {
    const el = target(e)
    if (el) { e.preventDefault(); show(el) }
  }
  function click(e: MouseEvent) {
    // A touch release can retarget the synthetic click to the new dialog,
    // including its confirm button. A fresh pointerdown clears consumed.
    if (consumed && e.detail) {
      e.preventDefault()
      e.stopPropagation()
    }
    consumed = undefined
  }
  onBeforeUnmount(cancel)
  return { start, move, cancel, context, click }
}
