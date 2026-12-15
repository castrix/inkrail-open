import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Novel } from '@prisma/client'
import { createError } from 'h3'
import { z } from 'zod'
import { originalLanguage, type IndonesianMetadata, type MetadataStatus } from '../../shared/utils/metadata-language'
import prisma from '../lib/prisma'
import { novelDirectory, writeAtomic } from './storage'
import { indonesianLabels } from './novel-labels'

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

// Keep the v1 input intact for validating files written before the split.
export function translationInput(novel: MetadataNovel) {
  const input = metadataInput(novel)
  const localized = indonesianLabels(input)
  if (localized.wordCountLabel !== undefined) input.wordCountLabel = ''
  if (localized.sourceStatus !== undefined) input.sourceStatus = ''
  return input
}

function digest(version: string, language: string, input: ReturnType<typeof metadataInput>) {
  return createHash('sha256').update(JSON.stringify([version, language, input])).digest('hex')
}
export function metadataKey(novel: MetadataNovel) {
  return digest('id-v2', novel.sourceLanguage, translationInput(novel))
}
function legacyKey(novel: MetadataNovel) {
  return digest('id-v1', novel.sourceLanguage, metadataInput(novel))
}
export const translationFile = (novel: MetadataNovel) => join(novelDirectory(novel), 'metadata.id.json')

function withCurrentLabels(novel: MetadataNovel, result: IndonesianMetadata) {
  const labels = indonesianLabels(novel)
  return {
    ...result, wordCountLabel: labels.wordCountLabel ?? result.wordCountLabel,
    sourceStatus: labels.sourceStatus ?? result.sourceStatus
  }
}
export async function saveTranslation(novel: MetadataNovel, result: IndonesianMetadata) {
  await writeAtomic(translationFile(novel), JSON.stringify({
    novelId: novel.id, key: metadataKey(novel), result: withCurrentLabels(novel, result)
  }))
}

async function readTranslation(novel: MetadataNovel) {
  try {
    const data = JSON.parse(await readFile(translationFile(novel), 'utf8'))
    if (data.novelId !== novel.id || typeof data.key !== 'string' || !/^[a-f0-9]{64}$/.test(data.key)) return
    return { key: data.key, result: metadataSchema.parse(data.result) }
  } catch { /* No translation, or an invalid file. Allow retry. */ }
}

const canTranslate = (novel: MetadataNovel) => novel.mediaType === 'NOVEL' && originalLanguage(novel.sourceLanguage) !== 'ID'
const enabled = () => process.env.INKRAIL_ENABLE_TRANSLATION === 'true'
const active = ['PENDING', 'RUNNING']

// When the old row still matches its v1 file we can upgrade it without guessing
// which parts of the original text were translated. Never promote a stale file.
export async function upgradeTranslation(before: MetadataNovel, current: MetadataNovel) {
  if (!canTranslate(current) || before.id !== current.id || translationFile(before) !== translationFile(current)
    || metadataKey(before) !== metadataKey(current)) return false
  const saved = await readTranslation(before)
  if (!saved || saved.key !== legacyKey(before)) return false
  await saveTranslation(current, saved.result)
  return true
}

export async function refreshTranslation(before: MetadataNovel & Pick<Novel, 'titleTranslated'>, current: MetadataNovel) {
  if (!canTranslate(current) || !before.titleTranslated) return
  if (metadataKey(before) !== metadataKey(current)) {
    await queueMetadata(current)
  } else if (before.wordCountLabel !== current.wordCountLabel || before.sourceStatus !== current.sourceStatus) {
    await upgradeTranslation(before, current)
  }
}

async function snapshot(novel: MetadataNovel) {
  const key = metadataKey(novel)
  const legacy = legacyKey(novel)
  const saved = await readTranslation(novel)
  const ready = saved && (saved.key === key || saved.key === legacy)
  // Keep a previous translation on screen while a real text edit is refreshed.
  const fallback = saved ? { result: withCurrentLabels(novel, saved.result) } : {}
  return { key, legacy, ready, fallback }
}

export async function metadataStatus(novel: MetadataNovel): Promise<MetadataStatus> {
  if (!canTranslate(novel)) return { status: 'ORIGINAL' }
  const { key, legacy, ready, fallback } = await snapshot(novel)
  if (ready) return { status: 'READY', ...fallback }
  if (!enabled()) return { status: 'DISABLED', ...fallback }
  const job = await prisma.scrapeJob.findFirst({
    where: { novelId: novel.id, type: metadataJob, OR: [
      { status: { in: active } }, { status: 'FAILED', payload: { in: [key, legacy] } }
    ] },
    orderBy: { updatedAt: 'desc' }, select: { status: true }
  })
  return { status: job?.status as MetadataStatus['status'] || (fallback.result ? 'STALE' : 'ORIGINAL'), ...fallback }
}

// Each worker reads the latest row when starting and rechecks the text before
// publishing. A sync and an ID tap can therefore share one job per novel.
export async function queueMetadata(novel: MetadataNovel, manual = false): Promise<MetadataStatus> {
  if (!canTranslate(novel)) return { status: 'ORIGINAL' }
  const { key, ready, fallback } = await snapshot(novel)
  if (ready) return { status: 'READY', ...fallback }
  if (!enabled()) {
    if (manual) throw createError({ statusCode: 409, statusMessage: 'Translation is disabled in the server settings.' })
    return { status: 'DISABLED', ...fallback }
  }
  return prisma.$transaction(async tx => {
    const existing = await tx.scrapeJob.findFirst({
      where: { novelId: novel.id, type: metadataJob, status: { in: active } }, select: { status: true }
    })
    if (existing) return { status: existing.status as 'PENDING' | 'RUNNING', ...fallback }
    await tx.scrapeJob.create({ data: { novelId: novel.id, type: metadataJob, payload: key, total: 1, priority: manual ? 30 : 8 } })
    return { status: 'PENDING' as const, queued: true, ...fallback }
  })
}
