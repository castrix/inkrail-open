import { baiduSettings } from './baidu-sync'
import { r2Status } from './r2-state'
import { mounted, setupDb, setupStatus, r2SetupStatus, writerRecord } from './cloud-setup-state'

export async function cloudSettings() {
  const [settings, r2] = await Promise.all([baiduSettings(), r2Status()])
  const db = setupDb()
  try {
    const active = mounted(db)
    const mount = active ? { provider: active.provider, mode: active.mode } : null
    const r = await r2SetupStatus(db), b = setupStatus(db, 'baidu')
    const importing = [r.job,b.job].some(job => job?.running && ['stream','download'].includes(job.action))
    const setup = {
      r2: !mount && !!r2.bucket && (writerRecord(db, 'r2') ? r.writer : r2.enabled || (!!r2.finished && r2.error !== 'setup')),
      baidu: !mount && (writerRecord(db, 'baidu') ? b.writer : !settings.paused || (!!settings.day && !settings.message.startsWith('Set up '))),
      importing,
      issue: r.job?.phase === 'failed' || b.job?.phase === 'failed'
    }
    return { ...settings, r2, setup, mount }
  } finally { db.close() }
}

// Keep both settings endpoints consistent. A cloud-only library needs its
// original provider until every local copy has passed verification.
export async function guardCloudChange(change: { paused?: boolean, r2Enabled?: boolean, syncNow?: boolean, cdn?: boolean, provider?: string }) {
  const { setup, mount } = await cloudSettings()
  if ((change.paused === false && !setup.baidu) || ((change.r2Enabled || change.syncNow) && !setup.r2)) {
    throw createError({ statusCode: 409, statusMessage: 'Set up this backup first' })
  }
  if (setup.importing || (mount?.mode === 'stream' && (change.cdn === false || (change.provider && change.provider !== mount.provider)))) {
    throw createError({ statusCode: 409, statusMessage: 'Finish downloading the library before changing delivery' })
  }
}
