import { deliveryFor, deliveryUrl, redirectDownload } from '~/server/services/cloud-delivery'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { skinForReader } from '~/server/services/dictionary/skin-evidence'

const contentTypes: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const query = getQuery(event)
  const original = query.original === '1'
  const fullBody = query.view === 'full'
  setHeader(event, 'cache-control', 'private, no-store')
  const skin = await skinForReader(id)
  if (!skin.imagePath) throw createError({ statusCode: 404, statusMessage: 'Image not found' })
  const path = fullBody
    ? (original ? skin.fullBodyPath : skin.fullBodyOptimizedPath || skin.fullBodyPath)
    : (original ? skin.imagePath : skin.optimizedPath || skin.imagePath)
  if (!path) throw createError({ statusCode: 404, statusMessage: 'Full-body image not found' })
  const url = await deliveryUrl(await deliveryFor(event), path)
  if (url) return redirectDownload(event, url)
  try {
    const image = await readFile(path)
    setHeader(event, 'content-type', contentTypes[extname(path).toLowerCase()] || 'application/octet-stream')
    return image
  } catch {
    throw createError({ statusCode: 404, statusMessage: 'Image file is missing' })
  }
})
