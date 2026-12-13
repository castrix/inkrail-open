import { describe, expect, it } from 'vitest'
import { rememberSourceCovers, sourceCover } from '../server/services/source-cover-cache'

describe('source cover cache', () => {
  it('remembers safe browse cover and referer URLs', () => {
    rememberSourceCovers('example', [{ sourceNovelId: '42', coverUrl: 'https://cdn.example/cover.webp', sourceUrl: 'https://example.test/book/42' }])
    expect(sourceCover('example', '42')).toEqual({ url: 'https://cdn.example/cover.webp', referer: 'https://example.test/book/42' })
  })

  it('rejects non-web cover URLs', () => {
    rememberSourceCovers('example', [{ sourceNovelId: 'private', coverUrl: 'file:///private/image.png' }])
    expect(sourceCover('example', 'private')).toBeUndefined()
  })
})
