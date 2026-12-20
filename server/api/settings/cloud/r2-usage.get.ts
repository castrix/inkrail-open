import { r2Client } from '../../../services/r2-client'
import { r2Usage } from '../../../services/r2-usage'
import { requireOwner } from '../../../utils/auth'

export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event, 'cache-control', 'private, no-store')
  try {
    return r2Usage(await r2Client())
  } catch {
    return { bucket: '', usage: null, checking: false, stale: false, unavailable: true }
  }
})
