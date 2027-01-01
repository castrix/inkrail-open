import { inflateRaw } from 'node:zlib'
import { promisify } from 'node:util'
import { imageContentType } from '../utils/image-format'
import { basename, relative, sep } from 'node:path'
import { NetdiskReader, openNetdisk } from './baidu-session-read'
import { currentMount } from './cloud-setup-state'
import { baiduTransport } from './baidu-transport'
import { realpath } from 'node:fs/promises'
import { HttpReader, Reader, ZipReader } from '@zip.js/zip.js'
import { storedCdnLinks } from './baidu-cdn'
import { storedR2Url } from './cloud-delivery'
import { imageEntry, storedMediaReference } from './archive-files'
import { baiduSettings } from './baidu-sync'
import { fileRanges, type FileRanges } from './file-ranges'
import { dataRoot } from './storage'
import prisma from '../lib/prisma'
import { MAX_ARCHIVE_IMAGE_BYTES, readerMedia } from '../../shared/utils/reader-media'

export async function archivePage(id: string) {
  const page = await prisma.mangaPage.findUnique({ where: { id }, select: { imagePath: true, downloadStatus: true } })
  if (!page?.imagePath || page.downloadStatus !== 'COMPLETED') throw createError({ statusCode: 404, statusMessage: 'File is unavailable' })
  return storedMediaReference(page.imagePath)
}

type Member = { offset: number, compressedSize: number, size: number, method: number }
class LocalZipReader extends Reader<FileRanges> {
  constructor(private readonly file: FileRanges) {
    super(file)
    this.size = file.size
  }

  override readUint8Array(offset: number, length: number) {
    return this.file.read(offset, length)
  }
}
type Source = LocalZipReader | HttpReader | NetdiskReader
const reads = new Map<string, { until: number, reader: Promise<Source> }>()
async function remoteReader(key: string, url: string, path: string, provider: 'r2'|'baidu'): Promise<Source> {
  const cached = reads.get(key)
  if (cached && cached.until > Date.now()) return cached.reader
  const create = async () => {
    const mount = provider === 'baidu' ? currentMount() : undefined
    if (mount?.provider === 'baidu' && baiduTransport()) {
      // Index via the signed-in adapter. An uncredentialed range probe decides
      // whether this archive also permits the browser to fetch pages directly.
      const [reader, direct] = await Promise.all([
        openNetdisk('/inkrail-open/' + relative(dataRoot(),path).split(sep).join('/'),mount.target),
        fetch(url,{headers:{ Range:'bytes=0-0' },redirect:'error',signal:AbortSignal.timeout(4000)})
          .then(async response => { await response.body?.cancel(); return response.status === 206 })
          .catch(() => false)
      ])
      reader.direct = direct
      return reader
    }
    const source = new HttpReader(url, { useRangeHeader:true, forceRangeRequests:true, preventHeadRequest:true })
    await source.init?.()
    return source
  }
  const reader = create()
  reads.set(key,{ until: Date.now() + 2 * 60_000, reader })
  if (reads.size > 16) reads.delete(reads.keys().next().value!)
  try { return await reader } catch (error) { reads.delete(key); throw error }
}
const indexes = new Map<string, Promise<Map<string, Member>>>()
async function index(source: Source) {
  const zip = new ZipReader(source, {
    // Some ZIP writers include a single "/" entry for the root directory.
    // Keep it a directory so it is skipped, and validate every real path as usual.
    normalizeFilename: name => name === '/' ? '__zip_root__/' : name
  })
  try {
    const entries = new Map<string, Member>()
    for await (const entry of zip.getEntriesGenerator()) {
      if (!entry.directory && !entry.encrypted && [0, 8].includes(entry.compressionMethod)) {
        entries.set(entry.filename.replaceAll('\\', '/'), { offset: entry.offset, compressedSize: entry.compressedSize, size: entry.uncompressedSize, method: entry.compressionMethod })
      }
    }
    return entries
  } finally { await zip.close() }
}
export async function cloudMember(id: string) {
  const file = await memberFor(await archivePage(id))
  // A null descriptor sends the browser back to its authenticated image or
  // media endpoint. No private helper or local file path crosses this boundary.
  return !file || (file.reader instanceof NetdiskReader && !file.reader.direct) ? null : file.member
}

export async function memberFor(ref: ReturnType<typeof storedMediaReference>) {
  const { cdn, provider } = await baiduSettings()
  if (!cdn) return null
  if (!ref.archived) return null
  const urls = provider === 'baidu' ? await storedCdnLinks(ref.path) : []
  const url = provider === 'r2' ? await storedR2Url(ref.path) : urls[0]
  if (!url) return null
  let source: Source, key: string
  try {
    const p = await realpath(ref.path)
    const folder = relative(await realpath(dataRoot()), p).split(/[\\/]/)[0]
    // R2 only signs a completed torrent with a verified receipt. Its original
    // ZIP is seekable exactly like an imported archive.
    if (folder !== 'archives' && folder !== 'torrents') return null
    const file = await fileRanges(p, MAX_ARCHIVE_IMAGE_BYTES)
    key = p + ':' + file.version
    source = new LocalZipReader(file)
  } catch (cause: any) {
    if (cause.code !== 'ENOENT') throw cause
    // Signing timestamps rotate. Do not cache credentials or rebuild the
    // central directory for every page in the same remote archive.
    key = provider + ':' + ref.path + ':' + new URL(url).pathname
    source = await remoteReader(key,url,ref.path,provider)
  }
  let pending = indexes.get(key)
  if (!pending) {
    pending = index(source)
    indexes.set(key, pending)
    if (indexes.size > 8) indexes.delete(indexes.keys().next().value!)
  }
  let member: Member | undefined
  try { member = (await pending).get(ref.entry.replaceAll('\\', '/')) }
  catch { indexes.delete(key); return null }
  if (!member) return null
  const header = await source.readUint8Array(member.offset, 30)
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
  if (header.length !== 30 || view.getUint32(0,true) !== 0x04034b50) return null
  const start = member.offset + 30 + view.getUint16(26,true) + view.getUint16(28,true)
  if (start + member.compressedSize > source.size || !Number.isSafeInteger(start)) return null
  return { reader: source, member: { ...member, start, url, provider, urls: urls.slice(0, 2), contentType: readerMedia(basename(ref.entry))?.contentType || 'application/octet-stream' } }
}

// Covers and the reader's same-origin fallback cannot pass an archive offset
// to an <img>. Fetch just the requested member, never the entire ZIP.
export async function cloudArchiveImage(stored: string) {
  const ref = storedMediaReference(stored)
  if (!ref.archived || !imageEntry(ref.entry)) return null
  const file = await memberFor(ref)
  if (!file) return null
  const { reader, member } = file
  const limit = MAX_ARCHIVE_IMAGE_BYTES
  if (!member || !Number.isSafeInteger(member.start) || member.start < 0 ||
      member.size < 1 || member.size > limit || member.compressedSize < 1 || member.compressedSize > limit) return null
  const bytes = await reader.readUint8Array(member.start,member.compressedSize)
  if (bytes.byteLength !== member.compressedSize) return null
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const body = member.method === 8 ? await promisify(inflateRaw)(data, { maxOutputLength: member.size }) : data
  if (body.length !== member.size) return null
  return { body, contentType: imageContentType(body, ref.entry) }
}
