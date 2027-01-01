import { authBypassEnabled } from '~/server/utils/auth'

export default defineEventHandler(event => {
  setHeader(event, 'cache-control', 'private, no-store')
  return { owner: true, authBypass: authBypassEnabled() }
})
