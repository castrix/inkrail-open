import { resolveSourceUrl } from '../../../services/source-url'

export default defineEventHandler(async event => {
  return resolveSourceUrl(await readBody(event), getRouterParam(event, 'source')!)
})
