import { z } from 'zod'
import { libraryProgress } from '../../services/library-progress'

export default defineEventHandler(async event => {
  const query = getQuery(event)
  const ids = z.array(z.string().min(1).max(100)).min(1).max(80).parse(String(query.ids || '').split(','))
  setHeader(event, 'cache-control', 'private, no-store')
  const { pages, chapters } = await libraryProgress(ids)
  if (query.totals === '1') {
    return Object.fromEntries(ids.map(id => [id, { pages: pages.get(id), chapters: chapters.get(id) }]))
  }
  return Object.fromEntries(ids.map(id => [id, chapters.get(id)?.completed ?? 0]))
})
