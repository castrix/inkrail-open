import { describe, expect, it } from 'vitest'
import { acceptsGzip, readerResponseType } from '../server/utils/reader-compression'

describe('reader compression', () => {
  it('negotiates explicit gzip support, including quality zero', () => {
    for (const h of ['gzip, deflate', 'br, GZip; q=0.5', 'gzip;q=1.0']) expect(acceptsGzip(h)).toBe(true)
    for (const h of [undefined, '', 'deflate', 'gzip;q=0.0, br', 'gzip; q=0, *', 'x-gzip2']) expect(acceptsGzip(h)).toBe(false)
  })
  it('limits compression to the reader documents and manifests', () => {
    for (const path of ['/api/manga/x', '/api/chapters/a', '/api/manga/stream', '/api/manga/reader/x']) expect(readerResponseType(path)).toBe('json')
    for (const path of ['/manga/x', '/novels/x/chapters/y', '/manga/x/read', '/sources/x/books/y/read']) expect(readerResponseType(path)).toBe('html')
    for (const path of ['/api/manga/pages/x/image', '/api/chapters/a/media', '/api/manga/stream/x/y/1', '/api/speedtest/download', '/login']) expect(readerResponseType(path)).toBeNull()
  })
})
