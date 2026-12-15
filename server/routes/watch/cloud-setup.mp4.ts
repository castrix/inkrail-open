import { resolve } from 'node:path'
import { serveLocalFile } from '~/server/services/reader-media'

// The static asset handler sends a full response even for a Range request.
// iPhone Safari needs byte ranges to start playback and seek.
export default defineEventHandler(event => {
  if (event.method !== 'GET' && event.method !== 'HEAD') {
    setHeader(event, 'allow', 'GET, HEAD')
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }
  return serveLocalFile(event, resolve('public/docs-media/cloud-setup.mp4'), 'video/mp4')
})
