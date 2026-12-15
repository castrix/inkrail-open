import type { QueueEstimate } from '~/shared/utils/job-eta'

// One visible clock for every row. Keep the countdown relative to the host,
// even on a phone whose clock differs. No network calls on second ticks.
export function provideQueueClock(summary: () => QueueEstimate | undefined) {
  const now = shallowRef(0)
  let offset = 0
  watch(() => summary()?.asOf, (value:number | undefined) => {
    if (!value) return
    offset = value - Date.now()
    now.value = value
  }, { immediate:true })
  useVisiblePolling(() => { if (summary()?.timed) now.value = Date.now()+offset }, 1000)
  provide('queue-clock', now)
}
