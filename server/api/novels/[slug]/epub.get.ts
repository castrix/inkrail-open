import { createReadStream } from 'node:fs'
import { epubDisposition } from '../../../services/epub'
import { epubFile } from '../../../services/epub-exports'
import { serveRange } from '../../../services/reader-media'

export default defineEventHandler(async event => {
  const slug = getRouterParam(event, 'slug', { decode: true })!
  const { file, bytes } = await epubFile(slug)
  setHeader(event, 'content-disposition', epubDisposition(slug))
  return serveRange(event, bytes, 'application/epub+zip',
    (start, end) => createReadStream(file, { start, end }), 'private, no-store')
})
