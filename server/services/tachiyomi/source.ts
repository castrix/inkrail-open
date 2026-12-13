import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isBridgeSource, extensionReference } from '../../../shared/utils/tachiyomi'
import { sourceRevision } from '../source-revisions'
import { recentRequests } from '../recent-requests'
import { writeAtomic } from '../storage'
import { installedSource } from './registry'
import { adapterRequest, runtimeRoot } from './runtime'

const remote = 'https://inkrail.invalid/'
type Book = {
  url: string, realUrl?: string, title: string, author?: string, artist?: string, description?: string, thumbnail?: string,
  genre?: string, status?: number, memo?: string
}
type Chapter = { url: string, name: string, date?: number, scanlator?: string, memo?: string }
type Page = { index: number, url: string, imageUrl?: string }
type Directory = { book: Book, chapters: Chapter[] }
type Site = Awaited<ReturnType<typeof installedSource>>
const directories = recentRequests<Directory>(64, 2 * 60_000)
const active = recentRequests<Page[]>(96, 5 * 60_000)
const covers = recentRequests<Book>(512, 10 * 60_000)
const writes = new Map<string,Promise<void>>()

function positive(value: unknown) {
  const id = String(value)
  if (!extensionReference.test(id)) throw new Error('Invalid manga or chapter identifier.')
  return id
}
function webUrl(url: string, base?: string) {
  try {
    const target = new URL(url, base || undefined)
    if (['http:', 'https:'].includes(target.protocol)) return target.href
  } catch { /* Some sources use internal paths. */ }
  return ''
}

// Opaque parser URLs and memos stay on the host. Stable IDs keep bookmarks and
// downloads valid across worker restarts, reordering and repository removal.
function identity(value: string) {
  if (!value || typeof value !== 'string') throw new Error('The extension returned an invalid reference.')
  const digest = createHash('sha256').update(value).digest().readBigUInt64BE()
  return String((digest >> 1n) || 1n)
}
function file(site: string, id: string, detail = false) {
  if (!isBridgeSource(site)) throw new Error('Invalid source identifier.')
  return resolve(runtimeRoot(), 'titles', site, positive(id) + (detail ? '.details' : '') + '.json')
}
async function store(path: string, data: Book | Directory) {
  const write = (writes.get(path) || Promise.resolve()).catch(() => {}).then(() => writeAtomic(path,JSON.stringify(data)))
  writes.set(path, write)
  try { await write } finally { if (writes.get(path) === write) writes.delete(path) }
}
async function lookup<T>(path: string): Promise<T | undefined> {
  try { return JSON.parse(await readFile(path,'utf8')) }
  catch (error: any) { if (error.code !== 'ENOENT') throw error }
}
async function preview(site: string, id: string) {
  return covers(site + '/' + id, async () => {
    const seed = await lookup<Book>(file(site,id))
    if (!seed) throw new Error('Open this title from its source again to refresh its link.')
    return seed
  })
}
const cacheKey = (site: string, id: string, ctx: Site) =>
  [site, sourceRevision(site), ctx.pkg.version, positive(id)].join(':')
async function directory(site: string, id: string, ctx: Site, refresh = false) {
  return directories(cacheKey(site,id,ctx), async () => {
    const seed = await preview(site,id)
    const result = await adapterRequest<Directory>(ctx.pkg,'details',{ source:ctx.source.id, book:seed })
    if (!result?.book || !Array.isArray(result.chapters)) throw new Error('Invalid extension directory.')
    const seen = new Set<string>()
    // Tachiyomi returns the newest chapter first. Inkrail stores reading order.
    result.chapters = result.chapters.filter(row => {
      if (!row.url || seen.has(row.url)) return false
      seen.add(row.url)
      return true
    }).reverse()
    await store(file(site,id,true),result)
    return result
  }, refresh)
}

async function chapterPages(site: string, id: string, chapter: string, ctx: Site, refresh = false) {
  const key = cacheKey(site,id,ctx) + ':' + positive(chapter)
  return active(key,async () => {
    const saved = await lookup<Directory>(file(site,id,true))
    const find = (r: Directory) => r.chapters.find(row => identity(row.url) === chapter)
    let item = !refresh && saved ? find(saved) : undefined
    if (!item) item = find(await directory(site,id,ctx,true))
    if (!item) throw new Error('Chapter unavailable. Refresh the title.')
    const pages = await adapterRequest<Page[]>(ctx.pkg,'pages',{ source:ctx.source.id, chapter:item })
    if (!Array.isArray(pages) || !pages.length || pages.length > 20000) throw new Error('No readable pages returned by this extension.')
    return pages
  },refresh)
}

export async function tachiChapterPages(site: string, id: string, chapter: string) {
  const pages = await chapterPages(site,id,chapter,await installedSource(site))
  return pages.map((_,index) => {
    const url = remote + site + '/' + id + '/' + chapter + '/' + (index + 1)
    return { sourcePageId:'c' + chapter + '.p' + (index + 1), sourceUrl:url, thumbnailUrl:url, position:index + 1 }
  })
}
async function image(ctx: Site, op: 'cover' | 'image', payload: { url: string } | { page: Page }) {
  const result = await adapterRequest<{contentType: string, bytes:Buffer}>(ctx.pkg,op,{ source:ctx.source.id,...payload })
  const b = result.bytes
  if (!b || b.length < 4) throw new Error('Empty extension image.')
  const type = b[0] === 255 && b[1] === 216 ? 'jpeg' : b.readUInt32BE(0) === 0x89504e47 ? 'png' :
    b.toString('ascii',0,3) === 'GIF' ? 'gif' : b.toString('ascii',8,12) === 'WEBP' ? 'webp' :
    /^ftypavi[fs]/.test(b.toString('ascii',4,12)) ? 'avif' : b.toString('ascii',0,2) === 'BM' ? 'bmp' : null
  if (!type) throw new Error('The extension did not return a supported image.')
  return { contentType:'image/' + type, bytes:b }
}

export async function tachiPageImage(site: string, id: string, chapter: string, position: number) {
  const ctx = await installedSource(site)
  async function load(refresh: boolean) {
    const pages = await chapterPages(site,id,chapter,ctx,refresh)
    if (!Number.isSafeInteger(position) || position < 1 || position > pages.length) throw new Error('Invalid page number.')
    return image(ctx,'image',{page:pages[position - 1]!})
  }
  try { return await load(false) } catch (err: any) {
    if (!/HTTP (401|403|404|410)/.test(err.message)) throw err
    return load(true)
  }
}

export async function tachiAsset(site: string, url: string) {
  const prefix = remote + site + '/'
  if (!url.startsWith(prefix)) throw new Error('Invalid extension image reference.')
  const parts = url.slice(prefix.length).split('/')
  const id = positive(parts[0])
  if (parts.length === 2 && parts[1] === 'thumbnail') {
    const ctx = await installedSource(site)
    const seed = await preview(site,id)
    const thumbnail = seed.thumbnail || (await lookup<Directory>(file(site,id,true)))?.book.thumbnail
    if (!thumbnail) throw new Error('No thumbnail for this title.')
    return (await image(ctx,'cover',{url:thumbnail})).bytes
  }
  if (parts.length !== 3) throw new Error('Invalid extension image reference.')
  return (await tachiPageImage(site,id,positive(parts[1]),Number(positive(parts[2])))).bytes
}

const statuses = ['','Ongoing','Completed','Licensed','Finished','Cancelled','On hiatus']
export async function invokeTachi(site: string, method: string, params: any) {
  const ctx = await installedSource(site)
  const { source, pkg } = ctx
  const describe = (book: Book, id: string) => {
    const sourceUrl = webUrl(book.realUrl || book.url,source.homeUrl) || webUrl(source.homeUrl) || remote + site + '/' + id
    return {
      sourceSite:site, sourceNovelId:id, titleOriginal:String(book.title || '').trim() || 'Untitled',
      author:book.author || book.artist || null, sourceUrl, indexUrl:sourceUrl,
      coverUrl:book.thumbnail ? remote + site + '/' + id + '/thumbnail' : null,
      language:source.language, mediaType:'MANGA', contentRating:pkg.rating === 'SAFE' ? 'SAFE' : 'ADULT',
      category:book.genre?.split(',')[0] || 'Manga', sourceStatus:statuses[book.status || 0] || null
    }
  }
  if (method === 'browse' || method === 'search') {
    const result = await adapterRequest<{items:Book[],more:boolean}>(pkg,'browse',{
      source:source.id, page:Number(positive(params.page || 1)), query:String(params.query || '').trim().slice(0,500),
      latest:params.sort === 'Latest' && source.latest
    })
    const books = new Map(result.items.filter(b => b.url).map(b => [identity(b.url),b]))
    const results = await Promise.all([...books].map(async ([id,book]) => {
      await store(file(site,id),book)
      await covers(site + '/' + id,async () => book,true)
      return describe(book,id)
    }))
    return { results, hasNext:!!result.more }
  }
  if (method === 'metadata') {
    const id = positive(params.id)
    const { book, chapters } = await directory(site,id,ctx,!!(params.forceRefresh || params.revalidate))
    return {
      ...describe(book,id), description:book.description || null, tags:book.genre?.split(',').map(t => t.trim()).filter(Boolean) || [], sourceUpdatedAt:null,
      wordCountLabel:chapters.length + ' chapters', pages:[], deferredChapters:true,
      mangaChapters:chapters.map((ch,i) => ({
        sourceChapterId:identity(ch.url), position:i+1, sourcePageIds:[], titleOriginal:ch.name || 'Chapter ' + (i+1)
      }))
    }
  }
  if (method === 'chapterPages') return tachiChapterPages(site,positive(params.id),positive(params.chapter))
  if (method === 'asset') return { base64:(await tachiAsset(site,String(params.url))).toString('base64') }
  throw new Error('This operation is unavailable for Tachiyomi sources.')
}
