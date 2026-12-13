import { expect, it } from 'vitest'
import { downloadEstimate } from '../shared/utils/download-estimate'

it('excludes warm-up and accepts a steady sustained rate after twelve measured seconds', () => {
  const samples = Array.from({ length: 31 }, (_, i) => ({ ms: i * 500, bytes: Math.max(0, i - 6) * 625000 }))
  expect(downloadEstimate(samples.slice(0, -1)).stable).toBe(false)
  expect(downloadEstimate(samples)).toEqual({ live: 10, sustained: 10, stable: true })
})
it('distinguishes fluctuating or stalled traffic from stable throughput', () => {
  let bytes = 0
  const samples = Array.from({ length: 41 }, (_, i) => ({ ms: i * 500, bytes: bytes += i % 8 < 4 ? 125000 : 1000 }))
  expect(downloadEstimate(samples).stable).toBe(false)
  expect(downloadEstimate(samples.map(p => ({ ...p, bytes: 0 }))).stable).toBe(false)
})
