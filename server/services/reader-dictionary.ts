import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { readerNameLookup } from '../utils/reader-name-lookup'
import { entityNames, type ReaderEntity } from '../../shared/utils/encyclopedia'

function parseAliases(value: string | null) {
  try {
    const names = JSON.parse(value || '[]')
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : []
  } catch { return [] }
}

type Chapter = { id: string, novelId: string, position: number }
type Context = {
  id: string, firstId: string | null, firstDescription: string | null,
  lastId: string | null, lastDescription: string | null, mentioned: bigint,
  skin: string | null, updated: Date | null, avatar: string | null, fullBody: string | null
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
             s.id AS skin, s.updatedAt AS updated, s.imagePath AS avatar, s.fullBodyPath AS fullBody
      FROM EncyclopediaEntry e
      LEFT JOIN EncyclopediaMention f ON f.id = (
        SELECT id FROM EncyclopediaMention WHERE entryId = e.id AND chapterPosition < ${chapter.position}
        ORDER BY chapterPosition ASC LIMIT 1)
      LEFT JOIN EncyclopediaMention l ON l.id = (
        SELECT id FROM EncyclopediaMention WHERE entryId = e.id AND chapterPosition < ${chapter.position}
        ORDER BY chapterPosition DESC LIMIT 1)
      LEFT JOIN CharacterVisualProfile p ON p.entryId = e.id
      LEFT JOIN CharacterSkin s ON s.id = (
        SELECT id FROM CharacterSkin WHERE profileId = p.id AND status = 'APPROVED'
        AND introducedAtPosition < ${chapter.position} ORDER BY introducedAtPosition DESC LIMIT 1)
      WHERE e.novelId = ${chapter.novelId} AND e.id IN (${Prisma.join(ids.slice(start, start + 400))})`)
    for (const row of rows) result.set(row.id, row)
  }
  return result
}

export async function readerDictionary(chapter: Chapter, text: string | null) {
  const names = await prisma.encyclopediaEntry.findMany({
    where: { novelId: chapter.novelId, firstPosition: { lt: chapter.position } },
    select: { id: true, type: true, originalName: true, translatedName: true, aliasesJson: true },
    orderBy: [{ type: 'asc' }, { translatedName: 'asc' }, { originalName: 'asc' }]
  })
  const appears = text === null ? null : readerNameLookup(text, names.length)
  const matches = names.map(({ aliasesJson, ...name }) => ({ ...name, aliases: parseAliases(aliasesJson) }))
    .filter(entry => !appears || entityNames(entry).some(appears))
  const byEntry = await contexts(chapter, matches.map(entry => entry.id))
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
    const row = byEntry.get(entry.id)
    const image = row?.skin && row.updated ? '/api/character-visuals/skins/' + row.skin + '/image?' : null
    return {
      ...entry, description: row?.lastDescription || '',
      avatarUrl: image && row?.avatar ? image + 'v=' + row.updated!.getTime() : null,
      fullBodyImageUrl: image && row?.fullBody ? image + 'view=full&v=' + row.updated!.getTime() : null,
      firstIntroduction: row?.firstId ? { description: row.firstDescription || '', chapter: chapters.get(row.firstId) || null } : null,
      lastAppearanceBeforeChapter: row?.lastId ? { description: row.lastDescription || '', chapter: chapters.get(row.lastId) || null } : null,
      mentionedHere: Boolean(row?.mentioned)
    }
  })
  return { entities, entryCount: names.length }
}
