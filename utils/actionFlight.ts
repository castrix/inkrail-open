export type FlightDestination = 'offline' | 'library' | 'workspace' | 'search' | 'browse' | 'more'
export type FlightLaunch = { destination: FlightDestination, x: number, y: number }
export const flightEvent = 'inkrail:action-flight'
export const flightDuration = 620

// Only defer decorative replays. Explicit actions and navigation start
// immediately, even if the previous animation hasn't landed.
let busyUntil = 0
export function prioritizeFlight() { busyUntil = performance.now() + flightDuration }
export function idleMotionDelay() { return Math.max(0, Math.ceil(busyUntil - performance.now())) }

// Capture the tap before a sheet closes or a pending button changes size. The
// caller can defer launching until a write succeeds, even when requests overlap.
export function prepareFlight(destination: FlightDestination, event: MouseEvent | SubmitEvent) {
  const control = 'submitter' in event ? event.submitter || event.currentTarget : event.currentTarget
  const tap = 'clientX' in event && (event.clientX || event.clientY)
  const rect = !tap && control instanceof Element ? control.getBoundingClientRect() : null
  const x = rect ? rect.left + rect.width / 2 : (event as MouseEvent).clientX
  const y = rect ? rect.top + rect.height / 2 : (event as MouseEvent).clientY
  const path = location.pathname
  return () => {
    if (path === location.pathname && Number.isFinite(x) && Number.isFinite(y)) {
      window.dispatchEvent(new CustomEvent<FlightLaunch>(flightEvent, { detail: { destination, x, y } }))
    }
  }
}

export function linkFlight(destination: FlightDestination, event: MouseEvent) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  prepareFlight(destination, event)()
}
