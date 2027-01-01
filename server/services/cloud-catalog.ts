import { createHash } from 'node:crypto'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { gzip, gunzip } from 'node:zlib'
import { z } from 'zod'
import { mediaEntry } from './archive-files'

export const indexName = 'backup/library-v1.json.gz'
export const maxIndexBytes = 48 * 1024 ** 2
export const maxPlainBytes = 192 * 1024 ** 2
export type CloudProvider = 'r2' | 'baidu'
export const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
export class BackupError extends Error {
  constructor(readonly code: 'invalid' | 'unavailable' | 'credentials' | 'missing' | 'changed' | 'space' | 'conflict' | 'integrity' | 'busy' | 'paused' | 'local' | 'incomplete' | 'remote' | 'setup') {
    super('Cloud backup: ' + code)
  }
}

// Treat the index as untrusted data on every host, including Windows. Keep
// drive letters, alternate streams, device names, traversal and hidden paths out.
export function portablePath(value: string) {
  if (!/^(library|archives|torrents)\//.test(value) || Buffer.byteLength(value) > 1000 ||
      /[\\:*?"<>|\u0000-\u001f]/.test(value) ||
      value.split('/').some(part => !part || part.startsWith('.') || /[. ]$/.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) return false
  if (value.startsWith('archives/') && value.split('/').length !== 2) return false
  if (value.startsWith('torrents/') && !/^torrents\/[a-f0-9]{40,64}\//i.test(value)) return false
  return !/\.(tmp|part|part\.etag|!qB|removing-[\da-f-]{36})$/i.test(value)
}

export function portableMedia(root: string, path: string | null) {
  if (!path) return null
  const archive = path.startsWith('archive:') ? JSON.parse(path.slice(8)) as { path: string, entry: string } : undefined
  const name = relative(root, archive?.path || path).split(sep).join('/')
  if (!portablePath(name) || isAbsolute(name)) throw new BackupError('invalid')
  return archive ? { path: name, entry: archive.entry } : { path: name }
}

export function localMedia(root: string, ref: Media | null) {
  if (!ref) return null
  if (!portablePath(ref.path)) throw new BackupError('invalid')
  const path = resolve(root, ref.path)
  return ref.entry ? 'archive:' + JSON.stringify({ path, entry: ref.entry }) : path
}

const id = z.string().regex(/^[\w-]{1,120}$/)
const date = z.number().int().min(0).max(8640000000000000)
const text = z.string().max(4096)
const short = text.nullable()
const kind = z.enum(['MANGA', 'NOVEL', 'REELS'])
const hash = z.string().regex(/^(?:[a-f0-9]{32}(?:-[1-9]\d{0,3})?|[a-f0-9]{64})$/)
const path = z.string().refine(portablePath)
const media = z.object({
  path,
  entry: z.string().min(1).max(4096).refine(name => !/[\0\r\n]|^[\\/]|^[A-Za-z]:/.test(name) && mediaEntry(name)).optional()
}).strict().nullable()
const url = z.string().max(8192).refine(value => {
  if (!value) return true
  try {
    const u = new URL(value)
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && !u.hash && publicUrl(value) === value
  } catch { return false }
})

// Signed page URLs, access tokens and session query parameters do not travel.
export function publicUrl(input: string | null) {
  if (!input) return ''
  try {
    const u = new URL(input)
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return ''
    u.hash = ''
    for (const k of [...u.searchParams.keys()]) {
      if (!/^(?:id|gid|page|p|chapter|book|lang|v|no|volume)$/i.test(k)) u.searchParams.delete(k)
    }
    return u.href.length <= 8192 ? u.href : ''
  } catch { return '' }
}

const file = z.object({
  path, metadata: z.string().max(16 * 1024 ** 2).optional(), bytes: z.number().int().nonnegative().max(640 * 1024 ** 3), hash,
  mime: z.string().max(160).regex(/^[\w.+-]+\/[\w.+-]+(?:; charset=utf-8)?$/i).optional()
}).strict()
const shelf = z.object({ id, name: text.min(1), isDefault: z.boolean(), isPrivate: z.boolean(), createdAt: date, updatedAt: date }).strict()
const title = z.object({
  id, slug: z.string().regex(/^[\p{L}\p{M}\p{N}_-]{1,240}$/u), sourceSite: z.string().regex(/^[\w-][\w.-]{0,159}$/),
  sourceNovelId: text.min(1), sourceUrl: url, indexUrl: url, titleOriginal: text, titleTranslated: short,
  author: short, category: short, wordCountLabel: short, sourceStatus: short,
  description: z.string().max(200000).nullable(), coverUrl: url.nullable(), coverPath: media, tagsJson: z.string().max(100000).nullable(),
  sourceLanguage: text, targetLanguage: text, mediaType: kind, contentRating: z.enum(['SAFE','ADULT']),
  sourceUpdatedAt: date.nullable(), lastScrapedAt: date.nullable(), createdAt: date, updatedAt: date
}).strict()
const listing = z.object({ id, novelId: id, libraryId: id, addedAt: date }).strict()
const page = z.object({
  id, novelId: id, sourcePageId: text, sourceUrl: url, position: z.number().int().nonnegative(),
  imagePath: media, downloadedAt: date.nullable()
}).strict()
const chapter = z.object({
  id, novelId: id, sourceChapterId: text, sourceUrl: url, position: z.number().int().nonnegative(),
  titleOriginal: text, titleTranslated: short, kind: text, sourcePath: path.nullable(),
  sourceHash: short, sourcePublishedAt: date.nullable(), scrapedAt: date.nullable()
}).strict()
const translation = z.object({
  id, chapterId: id, targetLanguage: text, status: z.enum(['TRANSLATED','APPROVED','NEEDS_REVIEW']),
  outputPath: path, sourceHash: short, translationHash: short, translatedAt: date.nullable(), approvedAt: date.nullable()
}).strict()
const schema = z.object({
  format: z.literal('inkrail-library'), version: z.literal(1), provider: z.enum(['r2','baidu']),
  writer: z.string().uuid(), savedAt: date,
  shelves: z.array(shelf).max(10000), titles: z.array(title).max(100000),
  listings: z.array(listing), pages: z.array(page), chapters: z.array(chapter), translations: z.array(translation),
  files: z.array(file).max(1000000)
}).strict()

export type BackupCatalog = z.infer<typeof schema>
export type BackupFile = z.infer<typeof file>
type Media = NonNullable<z.infer<typeof media>>

export function catalogSummary(c: BackupCatalog) {
  return {
    savedAt: c.savedAt, shelves: c.shelves.length, titles: c.titles.length,
    manga: c.titles.filter(t => t.mediaType === 'MANGA').length,
    novels: c.titles.filter(t => t.mediaType === 'NOVEL').length,
    reels: c.titles.filter(t => t.mediaType === 'REELS').length,
    files: c.files.length, bytes: c.files.reduce((s, f) => s + f.bytes, 0),
    pages: c.pages.filter(p => p.imagePath).length, chapters: c.chapters.filter(p => p.sourcePath).length,
    translations: c.translations.length
  }
}

// Saved Reels read one local JSON file per clip, even when the video is streamed.
export const indexFile = (name: string) => /^library\/[^/]+\/(?:manga-chapters|metadata(?:\.id)?|reels\/\d{6,})\.json$/.test(name)

export function validateCatalog(input: unknown, provider: CloudProvider) {
  try {
    const c = schema.parse(input)
    const ids = <T extends { id: string }>(items: T[]) => {
      const set = new Set(items.map(x => x.id))
      if (set.size !== items.length) throw new BackupError('invalid')
      return set
    }
    const shelves = ids(c.shelves), titles = ids(c.titles), chapters = ids(c.chapters)
    ids(c.pages); ids(c.translations); ids(c.listings)
    const names = new Set(c.files.map(f => f.path))
    const referenced = new Set(c.listings.map(l => l.novelId))
    if (c.provider !== provider || new Set(c.files.map(f => f.path.normalize('NFC').toLowerCase())).size !== c.files.length ||
        c.files.some(f => (f.hash.length === 64) !== (provider === 'baidu') ||
          (f.metadata !== undefined && (!indexFile(f.path) || Buffer.byteLength(f.metadata) !== f.bytes ||
            createHash(provider === 'r2' ? 'md5' : 'sha256').update(f.metadata).digest('hex') !== f.hash))) ||
        !Number.isSafeInteger(catalogSummary(c).bytes) || c.shelves.filter(s => s.isDefault).length > 1 ||
        c.listings.some(l => !shelves.has(l.libraryId) || !titles.has(l.novelId)) ||
        c.titles.some(t => !referenced.has(t.id) || (t.coverPath && !names.has(t.coverPath.path))) ||
        c.pages.some(p => !titles.has(p.novelId) || (p.imagePath && !names.has(p.imagePath.path))) ||
        c.chapters.some(p => !titles.has(p.novelId) || (p.sourcePath && !names.has(p.sourcePath))) ||
        c.translations.some(t => !chapters.has(t.chapterId) || !names.has(t.outputPath))) throw new BackupError('invalid')
    return c
  } catch { throw new BackupError('invalid') }
}

export async function packCatalog(c: BackupCatalog) {
  const raw = Buffer.from(JSON.stringify(c))
  if (raw.length > maxPlainBytes) throw new BackupError('invalid')
  const body = await promisify(gzip)(raw, { level: 5 })
  if (body.length > maxIndexBytes) throw new BackupError('invalid')
  return body
}

export async function unpackCatalog(bytes: Buffer, provider: CloudProvider) {
  if (!bytes.length || bytes.length > maxIndexBytes) throw new BackupError('invalid')
  try {
    const raw = await promisify(gunzip)(bytes, { maxOutputLength: maxPlainBytes })
    return validateCatalog(JSON.parse(raw.toString('utf8')), provider)
  } catch { throw new BackupError('invalid') }
}
