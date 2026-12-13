import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Novel } from '@prisma/client'
import { createError } from 'h3'
import { z } from 'zod'
import { originalLanguage, type MetadataStatus } from '../../shared/utils/metadata-language'
import prisma from '../lib/prisma'
import { novelDirectory } from './storage'

export const metadataJob = 'TRANSLATE_METADATA'
export type MetadataNovel = Pick<Novel, 'id' | 'slug' | 'sourceSite' | 'sourceNovelId' | 'titleOriginal' | 'author' | 'category'
  | 'description' | 'sourceStatus' | 'wordCountLabel' | 'tagsJson' | 'sourceLanguage' | 'mediaType'>

export const metadataSchema = z.object({
  title: z.string().trim().min(1).max(2000), author: z.string().max(2000), description: z.string().max(100000),
  category: z.string().max(2000), wordCountLabel: z.string().max(500), sourceStatus: z.string().max(500), tags: z.array(z.string().max(1000)).max(500)
})
export function metadataInput(novel: MetadataNovel) {
  let tags: string[] = []
  try { tags = z.array(z.string()).parse(JSON.parse(novel.tagsJson || '[]')) } catch { /* Legacy titles. */ }
  return {
    title: novel.titleOriginal, author: novel.author || '', category: novel.category || '',
    description: novel.description || '', sourceStatus: novel.sourceStatus || '', wordCountLabel: novel.wordCountLabel || '', tags
  }
}
export function metadataKey(novel: MetadataNovel) {
  return createHash('sha256').update(JSON.stringify(['id-v1', novel.sourceLanguage, metadataInput(novel)])).digest('hex')
}
export const translationFile = (novel: MetadataNovel) => join(novelDirectory(novel), 'metadata.id.json')

async function translatedMetadata(novel: MetadataNovel, key: string) {
  try {
    const data = JSON.parse(await readFile(translationFile(novel), 'utf8'))
    if (data.key === key && data.novelId === novel.id) return metadataSchema.parse(data.result)
  } catch { /* No translation, or an invalid file. Allow retry. */ }
}
const canTranslate = (novel: MetadataNovel) => novel.mediaType === 'NOVEL' && originalLanguage(novel.sourceLanguage) !== 'ID'
const enabled = () => process.env.INKRAIL_ENABLE_TRANSLATION === 'true'
const active = ['PENDING', 'RUNNING']
export async function metadataStatus(novel: MetadataNovel): Promise<MetadataStatus> {
  if (!canTranslate(novel)) return { status: 'ORIGINAL' }
  const key = metadataKey(novel)
  const result = await translatedMetadata(novel, key)
  if (result) return { status: 'READY', result }
  if (!enabled()) return { status: 'DISABLED' }
  const job = await prisma.scrapeJob.findFirst({
    where: { novelId: novel.id, type: metadataJob, payload: key, status: { in: [...active, 'FAILED'] } },
    orderBy: { updatedAt: 'desc' }, select: { status: true }
  })
  return { status: job?.status as MetadataStatus['status'] || 'ORIGINAL' }
}

// A new title and a simultaneous ID tap should share one job. SQLite serializes
// the transaction, and the worker checks the source digest before publishing.
export async function queueMetadata(novel: MetadataNovel, manual = false): Promise<MetadataStatus> {
  if (!canTranslate(novel)) return { status: 'ORIGINAL' }
  const key = metadataKey(novel)
  const result = await translatedMetadata(novel, key)
  if (result) return { status: 'READY', result }
  if (!enabled()) {
    if (manual) throw createError({ statusCode: 409, statusMessage: 'Translation is disabled in the server settings.' })
    return { status: 'DISABLED' }
  }
  return prisma.$transaction(async tx => {
    const existing = await tx.scrapeJob.findFirst({
      where: { novelId: novel.id, type: metadataJob, payload: key, status: { in: active } }, select: { status: true }
    })
    if (existing) return { status: existing.status as 'PENDING' | 'RUNNING' }
    await tx.scrapeJob.create({ data: { novelId: novel.id, type: metadataJob, payload: key, total: 1, priority: manual ? 30 : 8 } })
    return { status: 'PENDING' as const, queued: true }
  })
}
