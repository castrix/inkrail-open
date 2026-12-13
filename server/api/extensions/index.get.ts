import { extensionManager } from '~/server/services/extensions'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const { source } = getQuery(event)
  const data = await extensionManager().list()
  return source ? { installed: data.installed.filter((pkg: any) => pkg.manifest.id === source) } : data
})
