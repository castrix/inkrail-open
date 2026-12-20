import prisma from '../lib/prisma'
import { availableLabels } from './dictionary/store'
import { languageCode } from '../../shared/utils/translation-languages'
import { Prisma, type ScrapeJob } from '@prisma/client'

const DICTIONARY_DEPENDENTS = ['TRANSLATE_CHAPTER', 'REPAIR_TRANSLATION']

export function dictionaryScanCurrent(chapter: { sourceHash: string | null, encyclopediaScan: { status: string, sourceHash: string, identityVersion: number } | null }, upgradeIdentity = false) {
  // The dictionary is a prerequisite derived from Chinese source, not translation output.
  return chapter.encyclopediaScan?.status === 'COMPLETED' && chapter.encyclopediaScan.sourceHash === chapter.sourceHash && (!upgradeIdentity || chapter.encyclopediaScan.identityVersion >= 2)
}

export async function queueEncyclopediaScans(novelId: string, chapterIds?: string[], options: { retryFailed?: boolean, upgradeIdentity?: boolean, sourceIdentity?: boolean, requirePending?: boolean, language?:string, bookLanguage?:string } = {}) {
  const chapters = await prisma.chapter.findMany({
    where: { novelId, kind: { not: 'ANNOUNCEMENT' }, scrapeStatus: 'COMPLETED', sourcePath: { not: null }, sourceHash: { not: null }, ...(chapterIds?.length ? { id: { in: chapterIds } } : {}) },
    include: { encyclopediaScan: true }, orderBy: { position: 'asc' }
  })
  const localized=options.language && options.bookLanguage && options.language!==options.bookLanguage
    ? new Map(availableLabels(novelId,languageCode(options.language),Number.MAX_SAFE_INTEGER).map(l=>[l.chapterId,l.sourceHash])) : null
  let queued = 0
  for (const chapter of chapters) {
    if (dictionaryScanCurrent(chapter, options.upgradeIdentity) &&
        (!options.sourceIdentity || (chapter.encyclopediaScan?.identityVersion || 0) >= 3) &&
        (!localized || localized.get(chapter.id)===chapter.sourceHash)) continue
    // Automatic prerequisites must not repeatedly consume quota retrying failed scans.
    if (options.retryFailed === false && chapter.encyclopediaScan?.status === 'FAILED' && chapter.encyclopediaScan.sourceHash === chapter.sourceHash) continue
    const created = await prisma.$transaction(async tx => {
      const existing = await tx.scrapeJob.findFirst({ where: { type: 'EXTRACT_ENTITIES', payload: chapter.id, status: { in: ['PENDING', 'RUNNING', 'CANCEL_REQUESTED'] } } })
      if (existing) return false
      // A cancellation may have paused the dependent since the scheduler's read.
      if (options.requirePending && !await tx.scrapeJob.findFirst({
        where:{novelId,payload:chapter.id,type:{in:DICTIONARY_DEPENDENTS},status:'PENDING'},select:{id:true}
      })) return false
      await tx.encyclopediaScan.upsert({
        where: { chapterId: chapter.id },
        create: { chapterId: chapter.id, sourceHash: chapter.sourceHash!, status: 'PENDING' },
        update: { sourceHash: chapter.sourceHash!, translationHash: null, status: 'PENDING', error: null }
      })
      await tx.scrapeJob.create({ data: { novelId, type: 'EXTRACT_ENTITIES', payload: chapter.id, total: 1, priority: 10 } })
      return true
    })
    if (created) queued++
  }
  return queued
}

export async function ensureNovelDictionaryReady(novelId: string, chapterIds?: string[]) {
  const chapters = await prisma.chapter.findMany({
    where: { novelId, ...(chapterIds?.length ? { id: { in: chapterIds } } : {}), kind: { not: 'ANNOUNCEMENT' }, scrapeStatus: 'COMPLETED', sourcePath: { not: null }, sourceHash: { not: null } },
    select: { sourceHash: true, encyclopediaScan: { select: { status: true, sourceHash: true, identityVersion: true } } }
  })
  const active = await prisma.scrapeJob.count({ where: { novelId, ...(chapterIds?.length ? { payload: { in: chapterIds } } : {}), type: 'EXTRACT_ENTITIES', status: { in: ['PENDING', 'RUNNING', 'CANCEL_REQUESTED'] } } })
  if (!active && chapters.every(chapter => dictionaryScanCurrent(chapter))) return true
  await queueEncyclopediaScans(novelId, chapterIds, { retryFailed: false, requirePending:true })
  return false
}

export async function nextDictionaryReadyJob(scope: Prisma.ScrapeJobWhereInput) {
  const blockedNovels: string[] = []
  const waitingSkins:string[]=[]
  const scanning = await prisma.scrapeJob.findMany({ where: { type: 'EXTRACT_ENTITIES', status: { in: ['RUNNING', 'CANCEL_REQUESTED'] } }, select: { novelId: true }, distinct: ['novelId'] })
  const scanningNovels = scanning.map(job => job.novelId).filter((id): id is string => Boolean(id))
  while (true) {
    const candidate = await prisma.scrapeJob.findFirst({
      where: { AND: [scope, { status:'PENDING',id:{notIn:waitingSkins} }, { NOT: { type: { in: DICTIONARY_DEPENDENTS }, novelId: { in: blockedNovels } } }, { NOT: { type: 'EXTRACT_ENTITIES', novelId: { in: scanningNovels } } }] },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }]
    })
    if (!candidate) return null
    // Different people can render in parallel. Later outfits in the same
    // batch need the approved first face, even when jobs share a timestamp.
    if (candidate.type==='GENERATE_CHARACTER_IMAGE' && candidate.payload) {
      let skinId=candidate.payload
      if(skinId.startsWith('{')) {
        try {
          const edit=JSON.parse(skinId)
          skinId=edit.redesignSkin || edit.portraitFromSkin
        } catch { return candidate }
        if (typeof skinId!=='string' || !skinId) return candidate
      }
      const [prior]=await prisma.$queryRaw<{id:string}[]>`
        SELECT j.id FROM CharacterSkin k
        JOIN CharacterSkin p ON p.profileId=k.profileId AND p.introducedAtPosition<k.introducedAtPosition
        JOIN ScrapeJob j ON j.type='GENERATE_CHARACTER_IMAGE' AND j.novelId=${candidate.novelId}
        WHERE k.id=${skinId} AND j.status IN ('PENDING','RUNNING','CANCEL_REQUESTED')
        AND p.id=CASE WHEN json_valid(j.payload) THEN coalesce(json_extract(j.payload,'$.redesignSkin'),
          json_extract(j.payload,'$.portraitFromSkin'),j.payload) ELSE j.payload END LIMIT 1`
      if (prior) {waitingSkins.push(candidate.id);continue}
    }
    // Downloads may finish out of order. The dictionary processor requires chapter order.
    if (candidate.type === 'EXTRACT_ENTITIES' && candidate.novelId && candidate.payload) {
      const [first] = await prisma.$queryRaw<ScrapeJob[]>`
        SELECT j.* FROM ScrapeJob j JOIN Chapter c ON c.id = j.payload
        WHERE j.novelId = ${candidate.novelId} AND j.type = 'EXTRACT_ENTITIES' AND j.status = 'PENDING'
        ORDER BY c.position, j.createdAt, j.id LIMIT 1`
      return first || candidate
    }
    if (!candidate.novelId || !DICTIONARY_DEPENDENTS.includes(candidate.type) || await ensureNovelDictionaryReady(candidate.novelId, candidate.payload ? [candidate.payload] : [])) return candidate
    // A pending dictionary for one chapter must not hide ready siblings from the second worker.
    const ready = await prisma.$queryRaw<{ id: string }[]>`
      SELECT j.id FROM ScrapeJob j JOIN Chapter c ON c.id = j.payload
      JOIN EncyclopediaScan s ON s.chapterId = c.id AND s.status = 'COMPLETED' AND s.sourceHash = c.sourceHash
      WHERE j.novelId = ${candidate.novelId} AND j.type IN (${Prisma.join(DICTIONARY_DEPENDENTS)}) AND j.status = 'PENDING'
      AND NOT EXISTS (SELECT 1 FROM ScrapeJob scan WHERE scan.payload = j.payload AND scan.type = 'EXTRACT_ENTITIES'
                      AND scan.status IN ('PENDING', 'RUNNING', 'CANCEL_REQUESTED'))
      ORDER BY j.priority DESC, c.position, j.createdAt`
    if (ready.length) {
      const sibling = await prisma.scrapeJob.findFirst({
        where: { AND: [scope, { id: { in: ready.map(job => job.id) }, status: 'PENDING' }] },
        orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }]
      })
      if (sibling) return sibling
    }
    blockedNovels.push(candidate.novelId)
    // Re-query after enqueueing prerequisites; other novels can still make progress.
  }
}
