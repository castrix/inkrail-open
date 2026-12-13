export type SpeedSample = { ms: number, bytes: number }

function bytesAt(samples: SpeedSample[], time: number) {
  const right = samples.findIndex(sample => sample.ms >= time)
  if (right === -1) return samples.at(-1)!.bytes
  if (right === 0) return samples[0]!.bytes
  const before = samples[right - 1]!, after = samples[right]!
  return before.bytes + (after.bytes - before.bytes) * (time - before.ms) / (after.ms - before.ms)
}

// Adjacent two-second windows avoid reporting a single burst as sustained throughput.
export function downloadEstimate(samples: SpeedSample[]) {
  const end = samples.at(-1)!
  const rate = (start: number, finish: number) =>
    (bytesAt(samples, finish) - bytesAt(samples, start)) * 8 / ((finish - start) * 1000)
  const live = end.ms > 0 ? rate(Math.max(0, end.ms - 2500), end.ms) : 0
  const start = Math.max(3000, end.ms - 12000)
  const sustained = end.ms > start ? rate(start, end.ms) : live
  let stable = end.ms >= 15000 && sustained > 0
  if (stable) {
    for (let i = 0; i < 6; i++) {
      const from = start + i * 2000
      if (Math.abs(rate(from, from + 2000) - sustained) > sustained * 0.12) stable = false
    }
  }
  return { live, sustained, stable }
}
