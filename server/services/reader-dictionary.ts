import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { readerNameLookup } from '../utils/reader-name-lookup'
import { entityNames, type ReaderEntity } from '../../shared/utils/encyclopedia'
import { brief, dictionaryView, identityRelations } from './dictionary/identity'
import { completedPosition } from '../../shared/utils/dictionary'
import { readerSkinLookup } from './dictionary/skin-evidence'

function parseAliases(value: string | null) {
  try {
    const names = JSON.parse(value || '[]')
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : []
  } catch { return [] }
}

type Chapter = { id: string, novelId: string, position: number, novel?:{targetLanguage:string} }
type Context = {
  id: string, firstId: string | null, firstDescription: string | null,
  lastId: string | null, lastDescription: string | null, mentioned: bigint,
  appearance:string | null, appearancePosition:number | null
}

async function contexts(chapter: Chapter, ids: string[]) {
  const result = new Map<string, Context>()
  // Seek to both ends of the (entryId, chapterPosition) index. A recurring
  // character can have thousands of mentions, but only two appear in the reader.
  for (let start = 0; start < ids.length; start += 400) {
    const rows = await prisma.$queryRaw<Context[]>(Prisma.sql`
      SELECT e.id, f.chapterId AS firstId, f.description AS firstDescription,
             l.chapterId AS lastId, l.description AS lastDescription,
             EXISTS (SELECT 1 FROM EncyclopediaMention
                     WHERE entryId = e.id AND chapterId = ${chapter.id}) AS mentioned,
             a.physicalDescription AS appearance,a.chapterPosition AS appearancePosition
      FROM EncyclopediaEntry e
      LEFT JOIN EncyclopediaMention a ON a.id=(
        SELECT id FROM EncyclopediaMention WHERE entryId=e.id AND chapterPosition < ${chapter.position}
        AND physicalDescription IS NOT NULL AND physicalDescription <> '' ORDER BY chapterPosition DESC LIMIT 1)
      LEFT JOIN EncyclopediaMention f ON f.id = (
        SELECT id FROM EncyclopediaMention WHERE entryId = e.id AND chapterPosition < ${chapter.position}
        ORDER BY chapterPosition ASC LIMIT 1)
      LEFT JOIN EncyclopediaMention l ON l.id = (
        SELECT id FROM EncyclopediaMention WHERE entryId = e.id AND chapterPosition < ${chapter.position}
        ORDER BY chapterPosition DESC LIMIT 1)
      WHERE e.novelId = ${chapter.novelId} AND e.id IN (${Prisma.join(ids.slice(start, start + 400))})`)
    for (const row of rows) result.set(row.id, row)
  }
  return result
}

export async function readerDictionary(chapter: Chapter, text: string | null) {
  const progress=await prisma.readingProgress.findUnique({where:{novelId:chapter.novelId},select:{position:true,chapter:{select:{position:true}}}})
  const through=Math.max(0,Math.min(chapter.position-1,completedPosition(progress)))
  if (!through) return {entities:[],entryCount:0}
  const entries = await prisma.encyclopediaEntry.findMany({
    where: { novelId: chapter.novelId, firstPosition: { lte: through } },
    select: { id: true, type: true, originalName: true, translatedName: true, aliasesJson: true, firstPosition:true, locked:true },
    orderBy: [{ type: 'asc' }, { translatedName: 'asc' }, { originalName: 'asc' }]
  })
  const names = await dictionaryView(chapter.novelId,through,entries,undefined,undefined,chapter.novel?.targetLanguage)
  const appears = text === null ? null : readerNameLookup(text, names.length)
  const matches = names.map(({ aliasesJson, locked, firstPosition, ...name }) => ({ ...name, aliases: parseAliases(aliasesJson) }))
    .filter(entry => !appears || entityNames(entry).some(appears))
  const related=identityRelations(names)
  const [byEntry,lookup]=await Promise.all([
    contexts({...chapter,position:through+1},[...new Set(matches.flatMap(entry=>related(entry)))]),
    readerSkinLookup(chapter.novelId,through)
  ])
  const ids = new Set<string>()
  for (const row of byEntry.values()) {
    if (row.firstId) ids.add(row.firstId)
    if (row.lastId) ids.add(row.lastId)
  }
  const chapters = new Map((await prisma.chapter.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, position: true, titleOriginal: true, titleTranslated: true }
  })).map(item => [item.id, item]))
  const entities: ReaderEntity[] = matches.map(entry => {
    const rows=related(entry).map(id=>byEntry.get(id)).filter((r):r is Context=>!!r)
    const first=rows.filter(r=>r.firstId).sort((a,b)=>(chapters.get(a.firstId!)?.position||0)-(chapters.get(b.firstId!)?.position||0))[0]
    const row=rows.filter(r=>r.lastId).sort((a,b)=>(chapters.get(b.lastId!)?.position||0)-(chapters.get(a.lastId!)?.position||0))[0]
    const sameBody=new Set(related(entry,true))
    const physical=rows.filter(r=>sameBody.has(r.id) && r.appearance)
      .sort((a,b)=>(b.appearancePosition || 0)-(a.appearancePosition || 0))[0]
    const lastPosition=row?.lastId ? chapters.get(row.lastId)?.position || 0 : 0
    const current=entry.storyStatus && entry.storyStatus.position>=lastPosition
      ? entry.storyStatus.text : entry.localizedDescription || row?.lastDescription || ''
    return {
      ...entry, description:brief(entry,current),throughPosition:through,
      physicalDescription:entry.physicalDescription || physical?.appearance || undefined,
      appearancePosition:entry.physicalDescription ? entry.appearancePosition : physical?.appearancePosition ?? undefined,
      currentDescription:entry.type==='CHARACTER' ? current : undefined,
      ...lookup(sameBody),
      firstIntroduction: first?.firstId ? { description: brief(entry,entry.introduction || first.firstDescription || ''), chapter: chapters.get(first.firstId) || null } : null,
      lastAppearanceBeforeChapter: row?.lastId ? { description: brief(entry,current), chapter: chapters.get(row.lastId) || null } : null,
      mentionedHere: Boolean(byEntry.get(entry.id)?.mentioned)
    }
  })
  return { entities, entryCount: names.length }
}
