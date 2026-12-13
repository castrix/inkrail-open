import { openAsBlob } from 'node:fs'
import { basename, relative } from 'node:path'
import { realpath } from 'node:fs/promises'
import { BlobReader, HttpReader, ZipReader } from '@zip.js/zip.js'
import { storedCdnUrl } from './baidu-cdn'
import { storedMediaReference } from './archive-files'
import { baiduSettings, fingerprint } from './baidu-sync'
import { dataRoot } from './storage'
import prisma from '../lib/prisma'
import { readerMedia } from '../../shared/utils/reader-media'

export async function archivePage(id: string) {
  const page = await prisma.mangaPage.findUnique({ where: { id }, select: { imagePath: true, downloadStatus: true } })
  if (!page?.imagePath || page.downloadStatus !== 'COMPLETED') throw createError({ statusCode: 404, statusMessage: 'File is unavailable' })
  return storedMediaReference(page.imagePath)
}

type Member = { offset: number, compressedSize: number, size: number, method: number }
type Source = BlobReader | HttpReader
const indexes = new Map<string, Promise<Map<string, Member>>>()
async function index(source: Source) {
  const zip = new ZipReader(source)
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
  if (!(await baiduSettings()).cdn) return null
  const ref = await archivePage(id)
  if (!ref.archived) return null
  const url = await storedCdnUrl(ref.path)
  let source: Source, key: string
  try {
    const p = await realpath(ref.path)
    if (relative(await realpath(dataRoot()), p).split(/[\\/]/)[0] !== 'archives') return null
    key = p + ':' + await fingerprint(p)
    source = new BlobReader(await openAsBlob(p))
  } catch (cause: any) {
    if (cause.code !== 'ENOENT') throw cause
    key = url
    source = new HttpReader(url, { useRangeHeader: true, forceRangeRequests: true, preventHeadRequest: true })
    await source.init?.()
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
  return { ...member, start, url, contentType: readerMedia(basename(ref.entry))?.contentType || 'application/octet-stream' }
}
