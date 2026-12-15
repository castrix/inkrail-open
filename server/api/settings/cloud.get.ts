import { cloudSettings } from '~/server/services/cloud-settings'

export default defineEventHandler(event => {
  setHeader(event, 'cache-control', 'private, no-store')
  return cloudSettings()
})
