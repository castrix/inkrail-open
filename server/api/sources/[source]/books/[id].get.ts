import { sourceDetails } from '~/server/services/sources'
export default defineEventHandler(event => {
  const { index, compact } = getQuery(event)
  return sourceDetails(getRouterParam(event, 'source')!, getRouterParam(event, 'id')!,
    index === '1', index === '1' && compact === '1')
})
