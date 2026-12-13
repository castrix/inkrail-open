import { offlineNovel } from '~/server/services/offline-novel'

export default defineEventHandler(event => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  return offlineNovel(getRouterParam(event, 'slug')!)
})
