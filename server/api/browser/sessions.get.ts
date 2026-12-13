import { sessionSettings } from '../../services/browser'

export default defineEventHandler(event => {
  setHeader(event, 'cache-control', 'private, no-store')
  return sessionSettings(event)
})
