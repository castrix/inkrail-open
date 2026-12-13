import { isBridgeSource, extensionReference } from '../../../shared/utils/tachiyomi'
import { z } from 'zod'
import { tachiPageImage } from '../../services/tachiyomi/source'

export default defineEventHandler(async event => {
  const ref = z.string().regex(extensionReference)
  const { source, id, chapter, page } = z.object({
    source: z.string().refine(isBridgeSource), id: ref, chapter: ref, page: z.string().regex(/^[1-9]\d{0,4}$/)
  }).parse(getQuery(event))
  const image = await tachiPageImage(source, id, chapter, Number(page))
  setHeader(event, 'content-type', image.contentType === 'image/jpg' ? 'image/jpeg' : image.contentType)
  setHeader(event, 'cache-control', 'private, max-age=3600')
  setHeader(event, 'x-content-type-options', 'nosniff')
  return image.bytes
})
