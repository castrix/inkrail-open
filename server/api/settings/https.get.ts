import { ipHttps } from '../../services/ip-https'
import { isOwner } from '../../utils/auth'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const manager = ipHttps()
  if (!manager) throw createError({ statusCode: 503, statusMessage: 'HTTPS setup is unavailable.' })
  return { ...await manager.status(), owner: isOwner(event) }
})
