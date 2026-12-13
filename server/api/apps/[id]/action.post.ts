import { z } from 'zod'
import { discoverWebApps } from '~/server/services/apps'
import { controlManagedApp } from '~/server/services/managed-apps'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') || ''
  const { action } = z.object({ action: z.enum(['start', 'restart']) }).strict().parse(await readBody(event))
  const snapshot = await discoverWebApps(true)
  const app = snapshot.apps.find(candidate => candidate.managedId === id)
  const result = await controlManagedApp(id, action, app)
  return { ...result, apps: await discoverWebApps(true) }
})
