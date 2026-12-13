import { bookmarkSource, queueSourceDownload } from '~/server/services/scraper'
import { resolveSourceUrl } from '~/server/services/source-url'

export default defineEventHandler(async event => {
  const { source, id } = await resolveSourceUrl(await readBody(event))
  const bookmarked = await bookmarkSource(source, id)
  const download = await queueSourceDownload(source, id)
  return { novel: bookmarked.novel, chapterCount: 'directoryCount' in download ? download.directoryCount : download.pageCount, job: download.job }
})
