import { describe, it, expect, vi, beforeEach } from 'vitest'
const mocks = vi.hoisted(() => ({ findUnique: vi.fn(), metadata: vi.fn(), settings: vi.fn() }))
vi.mock('../server/services/baidu-sync', () => ({ baiduSettings: mocks.settings }))
vi.mock('../server/lib/prisma', () => ({ default: {novel:{findUnique:mocks.findUnique}} }))
vi.mock('../server/services/manga-stream', () => ({mangaStreamMetadata:mocks.metadata}))
import { readerManifest } from '../server/services/reader-manifest'
const local = { slug:'legacy',mediaType:'MANGA',sourceSite:'example-manga',sourceNovelId:'book',titleOriginal:'Saved',sourceUrl:'https://example.com',mangaPages:[{id:'local-1',sourcePageId:'one',position:1,imagePath:'saved.webp',downloadStatus:'COMPLETED',updatedAt:new Date(0)}] }
describe('reader compatibility', () => {
 beforeEach(()=>{vi.resetAllMocks();mocks.settings.mockResolvedValue({cdn:false});mocks.findUnique.mockResolvedValue(local)})
 it('keeps downloaded legacy source readers offline and unchanged', async()=>{
  const value=await readerManifest({sourceSite:'example-manga',sourceNovelId:'book'})
  expect(mocks.metadata).not.toHaveBeenCalled()
  expect(value.pages[0]).toMatchObject({sourcePageId:'one',archived:true,imageUrl:'/api/manga/pages/local-1/image?v=0'})
 })
 it('routes cloud reads according to whether the saved page belongs to a container', async () => {
  mocks.settings.mockResolvedValue({cdn:true})
  expect((await readerManifest({slug:'legacy'})).pages[0]?.imageUrl).toContain('&delivery=baidu')
  mocks.findUnique.mockResolvedValue({...local, sourceSite:'archive', mangaPages:[{...local.mangaPages[0],imagePath:'archive:{}',sourcePageId:'a.jpg'}]})
  expect((await readerManifest({slug:'legacy'})).pages[0]?.imageUrl).toContain('&cloudZip=1')
 })
 it('keeps library readers offline', async()=>{
  await readerManifest({slug:'legacy'});expect(mocks.metadata).not.toHaveBeenCalled()
 })
 it('routes local audio and video to seekable media endpoints without fetching a source', async()=>{
  mocks.findUnique.mockResolvedValue({...local,sourceSite:'archive',mangaPages:[{...local.mangaPages[0],sourcePageId:'2.mp3',imagePath:'archive:{}'},{...local.mangaPages[0],id:'local-2',sourcePageId:'3.webm',imagePath:'archive:{}',position:2}]})
  const value=await readerManifest({slug:'legacy'})
  expect(value.pages[0]).toMatchObject({mediaType:'audio',contentType:'audio/mpeg',imageUrl:'/api/manga/pages/local-1/media?v=0'})
  expect(value.pages[1]).toMatchObject({mediaType:'video',contentType:'video/webm',imageUrl:'/api/manga/pages/local-2/media?v=0'})
  expect(mocks.metadata).not.toHaveBeenCalled()
 })
 it('adds chapter metadata and reuses downloaded files by stable page ID',async()=>{
  mocks.metadata.mockResolvedValue({titleOriginal:'Remote',sourceUrl:'https://example.com',pages:[{sourcePageId:'one',position:2},{sourcePageId:'two',position:3}],mangaChapters:[{sourceChapterId:'ch',sourcePageIds:['one','two']}]})
  const value=await readerManifest({sourceSite:'mangadex',sourceNovelId:'book',chapter:'ch'})
  expect(value).toHaveProperty('mangaChapters')
  expect(value.pages[0]).toMatchObject({sourcePageId:'one',position:2,archived:true})
  expect(value.pages[1]).toMatchObject({sourcePageId:'two',position:3,proxied:true})
 })
})
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

it('restores chapter names for an existing library manga and reads the saved directory offline', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inkrail-chapters-'))
  vi.stubEnv('DATA_DIR', dir)
  const chapter = { sourceChapterId: '17', titleOriginal: 'Chapter 4.5', position: 1, sourcePageIds: ['one','two'] }
  mocks.findUnique.mockResolvedValue({ ...local, sourceSite: 'manhwa18' })
  mocks.settings.mockResolvedValue({ cdn: false })
  mocks.metadata.mockReset().mockResolvedValueOnce({ pages: [{ sourcePageId: 'one', position: 1 },{ sourcePageId: 'two', position: 2 }], mangaChapters: [chapter] })
  try {
    for (let i = 0; i < 2; i++) {
      const manifest = await readerManifest({ slug: 'legacy' })
      expect(manifest).toHaveProperty('mangaChapters', [chapter])
      expect(manifest.pages.map(page => page.archived)).toEqual([true, false])
    }
    expect(mocks.metadata).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
})
