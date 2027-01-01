import { createHash, randomBytes } from 'node:crypto'
import { createError } from 'h3'
import { baiduSettings } from './baidu-sync'
import { baiduSpeedTestFile } from './baidu-cdn'
import { r2Client, R2Error, type R2Client } from './r2-client'
import { R2_READ_SAMPLE } from './r2-key'
import { r2Status } from './r2-state'

// Only a neutral, private fixture can be used for a speed test. Never hand
// out a signed link to a random library or private archive as sample data.
const { key, bytes } = R2_READ_SAMPLE
const preparing = new Map<string, Promise<void>>()

async function ensureR2Sample(client: R2Client) {
  try {
    const existing = await client.head(key)
    if (existing.size !== bytes) throw new R2Error('integrity')
  } catch (error) {
    if (!(error instanceof R2Error) || error.code !== 'missing') throw error
    if (!(await r2Status(client)).enabled) throw createError({ statusCode: 409, statusMessage: 'Resume R2 sync once to prepare the test file.' })
    const data = randomBytes(bytes)
    try {
      await client.put(key, new Blob([data]), 'application/octet-stream', createHash('md5').update(data).digest('hex'), { createOnly: true })
    } catch (cause) {
      // Another host could have created it between the HEAD and PUT.
      if (!(cause instanceof R2Error) || cause.status !== 412 || (await client.head(key)).size !== bytes) throw cause
    }
  }
}

async function r2SpeedTestFile() {
  const client = await r2Client()
  let pending = preparing.get(client.identity)
  if (!pending) {
    pending = ensureR2Sample(client).finally(() => preparing.delete(client.identity))
    preparing.set(client.identity, pending)
  }
  await pending
  return { ready: true as const, bytes, urls: [await client.sign(key, 120)] }
}

// The provider is read from the host on every run, even when the reading
// switch is off. A failed cloud request must never measure the local server.
export async function cdnSpeedTestFile() {
  const { provider } = await baiduSettings()
  try {
    const file = await (provider === 'r2' ? r2SpeedTestFile() : baiduSpeedTestFile())
    return { provider, ready: file.ready, bytes: file.bytes, urls: file.urls }
  } catch (error) {
    const paused = (error as { statusCode?: number })?.statusCode === 409
    throw createError({
      statusCode: paused ? 409 : 503,
      statusMessage: paused ? 'Resume backup to prepare the test file.' : 'Could not prepare the CDN speed test.',
      data: { provider }
    })
  }
}
