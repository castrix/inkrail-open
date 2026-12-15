import { runR2Sync } from '../server/services/r2-sync'
import { r2Issue, r2Status, setR2Sync } from '../server/services/r2-state'

async function progress() {
  const status = await r2Status()
  console.log(new Date().toISOString(), JSON.stringify(status))
  return status
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--status')) return progress()
  if (args.includes('--pause')) {
    await setR2Sync({ enabled: false })
    return progress()
  }
  await setR2Sync(args.includes('--enable') ? { enabled: true } : { syncNow: true })
  const timer = setInterval(() => { void progress().catch(() => {}) }, 30_000)
  try { await runR2Sync(undefined, Number(process.env.INKRAIL_R2_CONCURRENCY) || 16) }
  finally { clearInterval(timer) }
  const result = await progress()
  if (result.error || result.failed) process.exitCode = 1
}

main().catch(error => { console.error('R2 sync failed', r2Issue(error)); process.exitCode = 1 })
