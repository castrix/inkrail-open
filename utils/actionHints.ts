import type { ObjectDirective } from 'vue'
import { idleMotionDelay } from './actionFlight'

// Give visible actions a turn by purpose. A gallery of 100 pages gets one
// turn for its individual downloads, just like a single chapter would.
const order = ['download', 'plus', 'page', 'down', 'more', 'filter', 'pin', 'language', 'bookmark', 'rename', 'trash', 'restore']
// Allow the longest motion (560 ms) to settle before the next icon moves.
const firstDelay = 500, nextDelay = 900, singleDelay = 2000
const visible = new Set<SVGSVGElement>()
let observer: IntersectionObserver | undefined
let reduced: MediaQueryList
let timer: number | undefined
let tracked = 0
let pressing = false
let last = ''
let current: SVGSVGElement | undefined
// Each SVG owns its animation. The shared timer only chooses which icon
// to start, so even a gallery full of download buttons has one active hint.
function play(icon: SVGSVGElement) {
  current = icon
  for (const clip of icon.querySelectorAll<SVGAnimationElement>('[begin="indefinite"]')) clip.beginElement()
}

function stop() {
  window.clearTimeout(timer)
  timer = undefined
  if (!current) return
  for (const clip of current.querySelectorAll<SVGAnimationElement>('[begin="indefinite"]')) clip.endElement()
  current = undefined
}

function schedule(delay = firstDelay) {
  if (!pressing && visible.size && !document.hidden && !reduced.matches) timer = window.setTimeout(hint, delay)
}

function activity(event?: Event) {
  if (event?.type === 'pointerdown') pressing = true
  if (event && ['pointerup', 'pointercancel', 'visibilitychange'].includes(event.type)) pressing = false
  stop()
  schedule()
}

function purpose(icon: SVGSVGElement) {
  const name = icon.dataset.hint!
  return name === 'download' && !icon.closest('[data-title-download]') ? 'page' : name
}

function hint() {
  stop()
  const delay = idleMotionDelay()
  if (delay) return schedule(delay)
  const dialog = document.querySelector('dialog[open]')
  if (document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return
  const choices = new Map<string, SVGSVGElement>()
  for (const icon of visible) {
    if ((dialog && !dialog.contains(icon)) || icon.closest(':disabled, [aria-disabled="true"], [inert]')) continue
    const kind = purpose(icon)
    if (!choices.has(kind)) choices.set(kind, icon)
  }
  const available = order.filter(key => choices.has(key))
  if (available.length) {
    last = available[(available.indexOf(last) + 1) % available.length]
    const icon = choices.get(last)!
    play(icon)
    visible.delete(icon)
    visible.add(icon)
  }
  schedule(available.length > 1 ? nextDelay : singleDelay)
}

const events = ['pointerdown', 'pointerup', 'pointercancel', 'keydown', 'scroll', 'focusin', 'focusout', 'visibilitychange']
function register(icon: SVGSVGElement, name: string) {
  if (!window.IntersectionObserver || typeof icon.querySelector<SVGAnimationElement>('[begin="indefinite"]')?.beginElement !== 'function') return
  icon.dataset.hint = name
  if (!observer) {
    reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    reduced.addEventListener('change', activity)
    for (const event of events) document.addEventListener(event, activity, { capture: true, passive: true })
    observer = new IntersectionObserver(entries => {
      let primaryAppeared = false
      for (const entry of entries) {
        const svg = entry.target as SVGSVGElement
        if (entry.intersectionRatio >= .95 && svg.dataset.hint) {
          visible.add(svg)
          const kind = purpose(svg)
          if (kind === 'download' || kind === 'plus') primaryAppeared = true
        } else visible.delete(svg)
      }
      // A slow book fetch can leave only the header visible for several seconds.
      // Give the newly available controls the first turn once the title arrives.
      if (primaryAppeared) last = ''
      if (primaryAppeared || !visible.size || (current && !visible.has(current))) stop()
      if (timer === undefined) schedule()
    }, { threshold: .95 })
  }
  tracked++
  observer.observe(icon)
}

function unregister(icon: SVGSVGElement) {
  if (!icon.dataset.hint) return
  delete icon.dataset.hint
  observer?.unobserve(icon)
  visible.delete(icon)
  if (current === icon) activity()
  if (--tracked) return
  stop()
  last = ''
  pressing = false
  observer?.disconnect()
  observer = undefined
  reduced.removeEventListener('change', activity)
  for (const event of events) document.removeEventListener(event, activity, true)
}

export const vIdleHint: ObjectDirective<SVGSVGElement, string | undefined> = {
  mounted(icon, { value }) { if (value) register(icon, value) },
  updated(icon, { value, oldValue }) {
    if (value === oldValue) return
    unregister(icon)
    if (value) register(icon, value)
  },
  beforeUnmount: unregister
}
