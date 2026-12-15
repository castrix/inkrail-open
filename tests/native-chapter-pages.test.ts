import { describe, expect, it, vi } from 'vitest'
import { nativeChapterPages, parseChapterPages } from '../server/services/native-chapter-pages'
import { mangaPageStates } from '../server/services/manga-downloads'
import { withChapterDownloads } from '../server/services/tachiyomi/chapters'
import { invalidateSource } from '../server/services/source-revisions'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('../server/services/extensions', () => ({ invokeSource: invoke }))

const page = (sourcePageId: string, position: number) => ({
  sourcePageId, position, sourceUrl: 'https://example.invalid/page.jpg', thumbnailUrl: 'https://example.invalid/thumb.jpg'
})

describe('native chapter page lists', () => {
  it('checks chapter ownership, positions, order and URLs while retaining holes in stable IDs', () => {
    const list = [page('12:2', 1), page('12:10', 2)]
    expect(parseChapterPages('12', [...list].reverse())).toEqual(list)
    for (const invalid of [
      [], [page('123:1', 1)], [page('12:0', 1)], [page('12:1', 2)],
      [page('12:2', 1), page('12:1', 2)], [page('12:1', 1), page('12:1', 2)],
      [page('12:1', 1), page('12:2', 1)], [{ ...page('12:1', 1), sourceUrl: 'file:///example' }]
    ]) expect(() => parseChapterPages('12', invalid)).toThrow()
  })

  it('shares lookups for one chapter, discards failures and invalidates on source changes', async () => {
    const get = (refresh = false) => nativeChapterPages('fixture', 'book', '12', refresh)
    invoke.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue([page('12:2', 1)])
    await expect(get()).rejects.toThrow('unavailable')
    await Promise.all([get(), get(), get()])
    await get()
    expect(invoke).toHaveBeenCalledTimes(2)
    await get(true)
    expect(invoke).toHaveBeenLastCalledWith('fixture', 'chapterPages', { id: 'book', chapter: '12', forceRefresh: true })
    invalidateSource('fixture')
    await get()
    expect(invoke).toHaveBeenCalledTimes(4)
    expect(() => nativeChapterPages('fixture', 'book', '12:3')).toThrow()
    expect(() => nativeChapterPages('tachi-kei.1', 'book', '12')).toThrow()
  })

  it('joins legacy pages numerically and keeps cancellation scoped to the selected chapter', () => {
    const chapters = ['12', '123'].map((sourceChapterId, i) => ({ sourceChapterId, position: i + 1, titleOriginal: 'Ch', sourcePageIds: [] }))
    const pages = [
      {sourcePageId:'12:10', downloadStatus:'PENDING'},
      {sourcePageId:'123:2', downloadStatus:'PENDING'},
      {sourcePageId:'12:2', downloadStatus:'COMPLETED'}
    ]
    const jobs = [{ status:'RUNNING', payload: JSON.stringify({ nativeChapter:'12' }) }]
    expect(mangaPageStates(pages, jobs).map(p=>p.downloadStatus)).toEqual(['PENDING','NOT_DOWNLOADED','COMPLETED'])
    expect(mangaPageStates(pages, [ { ...jobs[0]!, status: 'CANCELED' } ])[0]?.downloadStatus).toBe('NOT_DOWNLOADED')
    expect(withChapterDownloads(chapters, pages)).toMatchObject([
      { saved: 1, sourcePageIds: ['12:2', '12:10'] }, { saved: 0, sourcePageIds: ['123:2'] }
    ])
  })
})
