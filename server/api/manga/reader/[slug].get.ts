import { readerManifest } from '~/server/services/reader-manifest'
export default defineEventHandler(event => {
  const chapter = getQuery(event).chapter
  return readerManifest({ slug: getRouterParam(event, 'slug')!, chapter: typeof chapter === 'string' ? chapter : undefined })
})
