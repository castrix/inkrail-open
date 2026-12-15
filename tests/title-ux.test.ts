import { describe, expect, it, vi, afterEach } from 'vitest'
import { resolve } from 'node:path'
import { originalLanguage } from '../shared/utils/metadata-language'
import { indonesianLabels } from '../server/services/novel-labels'
import { metadataInput, metadataKey, translationInput, queueMetadata } from '../server/services/novel-metadata'
import { deferredJobChapter, withChapterDownloads } from '../server/services/tachiyomi/chapters'
import { parseDeferredChapters, parseMangaChapters } from '../shared/utils/manga-chapters'
import { mangaActivity, mangaPageStates, managedDownloadPath } from '../server/services/manga-downloads'
import { mangaCoverPath, mangaPagePath } from '../server/services/storage'

const novel = {
  id:'demo', slug:'demo', sourceSite:'novels', sourceNovelId:'fixture', sourceLanguage:'zh-Hant', mediaType:'NOVEL',
  author:'王小明', titleOriginal:'夜晚的火車', description:'月台', tagsJson:'["火車"]', category:'奇幻', sourceStatus:null, wordCountLabel:null
}
afterEach(()=>vi.unstubAllEnvs())
describe('Indonesian title metadata', () => {
  it('normalizes source labels without trying to translate an Indonesian title', async () => {
    for (const value of ['id','ID_id','id-ID','Indonesian','Bahasa Indonesia','ind']) {
      expect(originalLanguage(value)).toBe('ID')
      expect(await queueMetadata({ ...novel, sourceLanguage:value }, true)).toEqual({status:'ORIGINAL'})
    }
    expect(originalLanguage('zh-Hant')).toBe('ZH')
    expect(originalLanguage('English')).toBe('EN')
    expect(await queueMetadata({ ...novel, mediaType:'MANGA' }, true)).toEqual({status:'ORIGINAL'})
  })
  it('keeps changing counts and publishing states out of the translation request', () => {
    const current = { ...novel, wordCountLabel:'258.3萬字', sourceStatus:'連載' }
    expect(translationInput(current)).toEqual({ ...metadataInput(current), wordCountLabel:'', sourceStatus:'' })
    expect(metadataKey(current)).toBe(metadataKey({ ...current, wordCountLabel:'300万字', sourceStatus:'全本' }))
    expect(metadataKey(current)).toBe(metadataKey(novel))
    expect(indonesianLabels(current)).toEqual({ wordCountLabel:'2.583.000 karakter', sourceStatus:'Bersambung' })
    expect(indonesianLabels({ wordCountLabel:'41,200 characters', sourceStatus:'Completed' }))
      .toEqual({ wordCountLabel:'41.200 karakter', sourceStatus:'Tamat' })
    expect(indonesianLabels({ wordCountLabel:'1234 words', sourceStatus:'HIATUS' }))
      .toEqual({ wordCountLabel:'1.234 kata', sourceStatus:'Hiatus' })
    expect(indonesianLabels({ wordCountLabel:'０．０５万字', sourceStatus:'连载中' }))
      .toEqual({ wordCountLabel:'500 karakter', sourceStatus:'Bersambung' })
    expect(indonesianLabels(novel)).toEqual({ wordCountLabel:'', sourceStatus:'' })
    expect(translationInput({ ...novel, wordCountLabel:'One volume', sourceStatus:'Special edition' }))
      .toMatchObject({ wordCountLabel:'One volume', sourceStatus:'Special edition' })
  })
  it('invalidates translations when the source changes without overwriting the original', () => {
    const before = { ...novel }
    const input = metadataInput(novel)
    expect(input.tags).toEqual(['火車'])
    expect(input.title).toBe(novel.titleOriginal)
    expect(novel).toEqual(before)
    expect(metadataKey(before)).toBe(metadataKey(novel))
    for (const key of ['titleOriginal','description','author','category','wordCountLabel','sourceStatus','sourceLanguage','tagsJson']) {
      expect(metadataKey({ ...novel, [key]:'changed' })).not.toBe(metadataKey(novel))
    }
    expect(metadataInput({ ...novel, tagsJson:'broken' }).tags).toEqual([])
  })
})
describe('source and library manga actions', () => {
  it('keeps full-width adapter chapter IDs intact across listing and job parsing', () => {
    const id = '8685550123370146521'
    const raw = [{sourceChapterId:id,position:1,titleOriginal:'Example',sourcePageIds:[]}]
    expect(parseDeferredChapters(raw)[0]?.sourceChapterId).toBe(id)
    expect(deferredJobChapter(JSON.stringify({tachiyomiChapter:id}))).toBe(id)
    expect(deferredJobChapter(JSON.stringify({tachiyomiChapter:id + '0'}))).toBeUndefined()
  })
  it('uses chapter identity even when the chapter list changes position', () => {
    const raw = ['12','7'].map((id,i)=>({ sourceChapterId:id, position:i+1, sourcePageIds:[], titleOriginal:id }))
    const chapters = parseDeferredChapters(raw)
    expect(()=>parseMangaChapters(raw,[])).toThrow()
    expect(()=>parseDeferredChapters([...raw,raw[0]])).toThrow()
    const view = withChapterDownloads(chapters,[
      { sourcePageId:'c7.p2', downloadStatus:'COMPLETED' },
      { sourcePageId:'c7.p1', downloadStatus:'NOT_DOWNLOADED' },
      { sourcePageId:'c700.p1',downloadStatus:'COMPLETED' }
    ])
    expect(view[0]!.saved).toBe(0)
    expect(view[1]).toMatchObject({ sourcePageIds:['c7.p1','c7.p2'], saved:1 })
    const payload = JSON.stringify({ tachiyomiChapter:'7' })
    expect(deferredJobChapter('[]')).toBeUndefined()
    expect(deferredJobChapter('{bad')).toBeUndefined()
    expect(mangaActivity([{ status:'RUNNING',payload }])).toMatchObject({ busy:true, chapters:['7'] })
    expect(mangaActivity([{ status:'PAUSED',payload }])).toMatchObject({ busy:false, paused:true })
  })
  it('reports only actual chapter jobs, including paused and stopping reservations', () => {
    const job = (status:string, id:string) => ({status, payload:JSON.stringify({tachiyomiChapter:id})})
    const live = [job('CANCEL_REQUESTED','12'), job('WAITING_FOR_ACCESS','123'), job('PENDING','1')]
    const past = [job('CANCELED','17'), job('COMPLETED','19'), job('PARTIAL','20'),job('FAILED','15')]
    expect(mangaActivity(past)).toMatchObject({busy:false,paused:false,chapters:[],chapterStates:{}})
    const state = mangaActivity([...past,...live])
    expect(state.chapterStates).toEqual({'12':'CANCEL_REQUESTED','123':'WAITING_FOR_ACCESS','1':'PENDING'})
    expect(state.unscoped).toBe(false)
    expect(mangaActivity([{status:'RUNNING',payload:null}]).unscoped).toBe(true)
    expect(mangaActivity([job('RATE_LIMITED','2')])).toMatchObject({busy:false,paused:true})
  })
  it('hides old queue markers without hiding real chapter or page reservations', () => {
    const pages = [
      {id:'a',sourcePageId:'c12.p1',downloadStatus:'PENDING'},
      {id:'b',sourcePageId:'c123.p1',downloadStatus:'DOWNLOADING'},
      {id:'c',sourcePageId:'native',downloadStatus:'PENDING'},
      {id:'d',sourcePageId:'c12.p2',downloadStatus:'COMPLETED'},
      {id:'e',sourcePageId:'c12.p3',downloadStatus:'FAILED'}
    ]
    const jobs = [
      {status:'CANCELED',payload:JSON.stringify({tachiyomiChapter:'12'})},
      {status:'RUNNING',payload:JSON.stringify({tachiyomiChapter:'123'})},
      {status:'PENDING',payload:JSON.stringify({chapterIds:['c']})}
    ]
    expect(mangaPageStates(pages,jobs).map(p=>p.downloadStatus)).toEqual([
      'NOT_DOWNLOADED','DOWNLOADING','PENDING','COMPLETED','FAILED'
    ])
    expect(mangaPageStates(pages,[]).map(p=>p.downloadStatus)).toEqual([
      'NOT_DOWNLOADED','NOT_DOWNLOADED','NOT_DOWNLOADED','COMPLETED','FAILED'
    ])
    expect(pages[0]!.downloadStatus).toBe('PENDING')
  })
  it('only accepts page files managed for this particular title', () => {
    vi.stubEnv('DATA_DIR',resolve('test-data'))
    const page = { position: 1, sourceUrl: 'https://example.com/image.webp' }
    const managed = mangaPagePath(novel,page)
    expect(managedDownloadPath(novel,managed,false)).toBe(managed)
    for (const path of [resolve('outside.webp'), mangaCoverPath(novel,page.sourceUrl), mangaPagePath({...novel,slug:'other'}, page), managed+'.bak']) {
      expect(()=>managedDownloadPath(novel,path,true)).toThrow()
    }
    const archive = 'archive:' + JSON.stringify({ path:resolve('test-data','torrents','a'.repeat(40),'file.cbz'),entry:'page.jpg' })
    expect(()=>managedDownloadPath(novel,archive,true)).toThrow()
    expect(()=>managedDownloadPath({...novel,sourceSite:'ehentai'},archive,false)).toThrow()
  })
})
