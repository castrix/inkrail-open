import { IncomingMessage } from 'node:http'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { appendResponseHeader, getHeader, getRequestURL, getResponseHeader, getResponseStatus, setResponseHeader } from 'h3'
import { acceptsGzip, readerResponseType } from '../utils/reader-compression'

const compress = promisify(gzip)

export default defineNitroPlugin(nitro => {
  nitro.hooks.hook('beforeResponse', async (event, response) => {
    // Nuxt's internal SSR fetches need ordinary JS data. Never touch image,
    // archive, range, redirect, error or speed-test responses.
    if (event.method !== 'GET' || !(event.node.req instanceof IncomingMessage) ||
        event.handled || getResponseStatus(event) !== 200 || getHeader(event, 'range') ||
        getResponseHeader(event, 'content-encoding') || getResponseHeader(event, 'content-length')) return
    const kind = readerResponseType(getRequestURL(event).pathname)
    if (!kind || !response.body) return
    appendResponseHeader(event, 'Vary', 'Accept-Encoding')
    if (!acceptsGzip(getHeader(event, 'accept-encoding'))) return
    const body = response.body
    const text = kind === 'html' ? body
      : Object.getPrototypeOf(body) === Object.prototype ? JSON.stringify(body) : null
    if (typeof text !== 'string' || text.length < 2048) return
    const compressed = await compress(text, { level: 3 })
    if (compressed.length >= Buffer.byteLength(text)) return
    setResponseHeader(event, 'content-type', (kind === 'html' ? 'text/html' : 'application/json') + '; charset=utf-8')
    setResponseHeader(event, 'content-encoding', 'gzip')
    response.body = compressed
  })
})
