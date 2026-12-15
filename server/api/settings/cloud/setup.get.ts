import { statfs } from 'node:fs/promises'
import { dataRoot } from '~/server/services/storage'
import { localLibrary } from '~/server/services/cloud-library'
import { mounted, setupDb, setupStatus, r2SetupStatus } from '~/server/services/cloud-setup-state'
import { directCloudHost, localCredentialForm } from '~/server/utils/cloud-host'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const db = setupDb()
  try {
    const mount = mounted(db)
    const disk = await statfs(dataRoot()).catch(() => null)
    return {
      local: localLibrary(),
      mount: mount ? { provider: mount.provider, mode: mount.mode, revision: mount.revision } : null,
      r2: await r2SetupStatus(db), baidu: setupStatus(db, 'baidu'),
      canConnectR2: localCredentialForm(event), canConnectBaidu: directCloudHost(event), windows: process.platform === 'win32',
      freeBytes: disk ? disk.bavail * disk.bsize : null
    }
  } finally { db.close() }
})
