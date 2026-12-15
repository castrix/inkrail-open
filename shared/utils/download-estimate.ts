export type SpeedSample = { ms: number, bytes: number }

function bytesAt(samples: SpeedSample[], time: number) {
  const right = samples.findIndex(sample => sample.ms >= time)
  if (right === -1) return samples.at(-1)!.bytes
  if (right === 0) return samples[0]!.bytes
  const before = samples[right - 1]!, after = samples[right]!
  return before.bytes + (after.bytes - before.bytes) * (time - before.ms) / (after.ms - before.ms)
}

// Both sources use the same budget and timing. Ignore connection ramp-up only
// when enough measured time remains. Compare adjacent windows so a cached
// burst or a long pause cannot end the run early.
export function downloadEstimate(samples: SpeedSample[]) {
  const { ms, bytes } = samples.at(-1)!
  const rate = (start: number, end: number) =>
    (bytesAt(samples, end) - bytesAt(samples, start)) * 8 / ((end - start) * 1000)
  const live = ms > 0 ? rate(Math.max(0, ms - 1800), ms) : 0
  const sustained = ms > 3500 ? rate(Math.max(1500, ms - 8000), ms) : ms > 0 ? bytes * 8 / (ms * 1000) : 0
  let stable = ms >= 6500 && sustained > 0
  for (let i = 0; stable && i < 4; i++) {
    const end = ms - i * 1250
    if (Math.abs(rate(end - 1250, end) - sustained) > sustained * 0.16) stable = false
  }
  return { live, sustained, stable }
}
