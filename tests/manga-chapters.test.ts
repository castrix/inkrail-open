import { describe, it, expect } from 'vitest'
import { mangaAvailabilitySchema } from '../server/services/manga-pages'
import { parseMangaChapters } from '../shared/utils/manga-chapters'
const pages = [{sourcePageId:'a:1'}, {sourcePageId:'b:1'}]
const chapter = (id: string, position: number) => ({sourceChapterId:id,titleOriginal:`Chapter ${id}`,position,sourcePageIds:[`${id}:1`]})
describe('optional manga chapters', () => {
  it('keeps old manga without chapter metadata supported', () => {
    expect(parseMangaChapters(undefined, pages)).toBeUndefined()
    expect(parseMangaChapters([], pages)).toEqual([])
  })
  it('orders chapters while preserving stable page identities', () => {
    expect(parseMangaChapters([chapter('b',2),chapter('a',1)],pages)?.map(c=>c.sourcePageIds)).toEqual([['a:1'],['b:1']])
  })
  it('rejects unknown, duplicate and missing page references', () => {
    expect(()=>parseMangaChapters([chapter('c',1)],pages)).toThrow()
    expect(()=>parseMangaChapters([chapter('a',1),chapter('a',2)],pages)).toThrow()
    expect(()=>parseMangaChapters([chapter('a',1)],pages)).toThrow()
  })
})

describe('publisher-only manga editions', () => {
  const edition = { language: 'pt-br', sourceNovelId: 'sample:pt-br' }
  const directory = (url: string) => ({
    editions: [edition], externalChapters: [{ titleOriginal: 'Chapter 1', url }]
  })
  it('keeps the exact alternate source ID and an explicit HTTPS link', () => {
    const valid = directory('https://publisher.example/read/1')
    expect(mangaAvailabilitySchema.parse(valid)).toEqual(valid)
    expect(mangaAvailabilitySchema.parse({ editions: [], externalChapters: [] })).toEqual({ editions: [], externalChapters: [] })
  })
  it('rejects malformed language codes and unsafe navigation targets', () => {
    expect(mangaAvailabilitySchema.safeParse({ editions: [{ ...edition, language: 'en/xx' }], externalChapters: [] }).success).toBe(false)
    for (const link of ['javascript:alert(1)', '/api/foo', 'http://example.org', 'https://a:b@example.org', 'https://example.org:8443']) {
      expect(mangaAvailabilitySchema.safeParse(directory(link)).success).toBe(false)
    }
  })
})
