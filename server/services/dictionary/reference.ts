import prisma from '../../lib/prisma'
import { dictionaryView, brief, identityRelations } from './identity'
import { dictionaryMode } from './store'
import { worldAt } from './world'
import { readerSkinLookup, skinBoundaries } from './skin-evidence'

export async function novelReference(novel:{id:string}, throughPosition:number) {
  const entries = throughPosition ? await prisma.encyclopediaEntry.findMany({
    where: { novelId: novel.id, firstPosition: { lte: throughPosition } },
    include: { mentions: { where: { chapterPosition: { lte: throughPosition } }, orderBy: { chapterPosition: 'desc' }, take: 1 } },
    orderBy: [{ type: 'asc' }, { translatedName: 'asc' }, { originalName: 'asc' }]
  }) : []
  const enhanced=dictionaryMode()==='consistent'
  const encyclopediaEntries = await dictionaryView(novel.id,throughPosition,entries,enhanced)
  const labels = new Map(encyclopediaEntries.map(entry=>[entry.id,entry.translatedName]))
  const collisionCounts = new Map<string, number>()
  for (const entry of encyclopediaEntries) {
    const key = `${entry.type}:${(entry.translatedName || '').toLocaleLowerCase().replace(/[^a-z0-9\u3400-\u9fff]/g, '')}`
    if (entry.translatedName) collisionCounts.set(key, (collisionCounts.get(key) || 0) + 1)
  }
  const characterVisuals = throughPosition ? await prisma.characterVisualProfile.findMany({
    where: { novelId: novel.id, firstPosition: { lte: throughPosition }, excluded: false,
      entry: { type:'CHARACTER', firstPosition:{lte:throughPosition} } },
    include: { entry: true, skins: { orderBy: { introducedAtPosition: 'asc' } } },
    orderBy: { importanceScore: 'desc' }
  }) : []
  const [knownAt,lookup]=await Promise.all([skinBoundaries(novel.id),readerSkinLookup(novel.id,throughPosition)])
  const related=identityRelations(encyclopediaEntries)
  // One mention per (entry, chapter). Count only completed chapters, including after a rewind.
  const appearances=new Map((throughPosition ? await prisma.$queryRaw<{entryId:string,description:string|null,chapterCount:bigint}[]>`
    SELECT e.id AS entryId, m.description,
      (SELECT COUNT(*) FROM EncyclopediaMention seen
       WHERE seen.entryId=e.id AND seen.chapterPosition<=${throughPosition}) AS chapterCount
    FROM EncyclopediaEntry e LEFT JOIN EncyclopediaMention m
      ON m.entryId=e.id AND m.chapterId=e.firstChapterId AND m.chapterPosition<=${throughPosition}
    WHERE e.novelId=${novel.id} AND e.type='CHARACTER' AND e.firstPosition<=${throughPosition}` : [])
    .map(row=>[row.entryId,{introduction:row.description ?? undefined,count:Number(row.chapterCount)}]))
  return {
    throughPosition,consistent:enhanced,world:enhanced ? await worldAt(novel.id,throughPosition) : undefined,
    characterVisuals: characterVisuals.map(profile => {
      const unlocked=profile.skins.filter(s=>knownAt(s)<=throughPosition)
      const lockedSkinCount=profile.skins.filter(s=>s.status!=='DISMISSED' && knownAt(s)>throughPosition).length
      const ahead=profile.evidenceThroughPosition>throughPosition || unlocked.length!==profile.skins.length
      const mentionedChapterCount=appearances.get(profile.entryId)?.count ?? 0
      // Profile metadata is computed across the scan range. It can refer to
      // later chapters, including after the reader rewinds. Only expose fields
      // supported at this point, plus anonymous slots for upcoming designs.
      const status=ahead
        ? unlocked.find(s=>['GENERATING','QUEUED','APPROVED'].includes(s.status))?.status || 'CANDIDATE'
        : profile.status
      return {
        id: profile.id, entryId: profile.entryId, name: labels.get(profile.entryId) || profile.entry.translatedName || profile.entry.originalName,
        originalName: profile.entry.originalName, importanceScore: ahead ? mentionedChapterCount*10 : profile.importanceScore,
        mentionedChapterCount, status, lockedSkinCount,
        evidenceThroughPosition: Math.min(throughPosition,profile.evidenceThroughPosition),
        skinDetectionStatus: profile.skinDetectionStatus,
        skinDetectionError: ahead ? null : profile.skinDetectionError,
        skinDetectedAt: ahead ? null : profile.skinDetectedAt,
        visualIdentity: !ahead && profile.visualIdentityJson ? JSON.parse(profile.visualIdentityJson) : null,
        error: ahead ? null : profile.error,
        skins: [
          ...unlocked.map(skin => {
            const url=`/api/character-visuals/skins/${skin.id}/image?`
            const version='v='+skin.updatedAt.getTime()
            return {
              id:skin.id, name:skin.name, description:skin.description, changeType:skin.changeType,
              confidence:skin.confidence, origin:skin.origin, introducedAtPosition:skin.introducedAtPosition,
              status:skin.status, locked:false, isDefault:skin.isDefault, error:skin.error,
              imageUrl:skin.imagePath ? url+version : null,
              originalImageUrl:skin.imagePath ? url+'original=1&'+version : null,
              fullBodyImageUrl:skin.fullBodyPath ? url+'view=full&'+version : null,
              originalFullBodyImageUrl:skin.fullBodyPath ? url+'view=full&original=1&'+version : null
            }
          }),
          ...Array.from({length:lockedSkinCount},()=>({locked:true}))
        ]
      }
    }).sort((a,b)=>b.importanceScore-a.importanceScore || a.name.localeCompare(b.name)),
    encyclopediaEntries: encyclopediaEntries.map(entry => ({
      id: entry.id, type: entry.type, originalName: entry.originalName, translatedName: entry.translatedName,
      ...lookup(related(entry,true)),throughPosition,displayAliases:entry.displayAliases,
      introduction:entry.introduction || appearances.get(entry.id)?.introduction,
      mentionedChapterCount: entry.type==='CHARACTER' ? appearances.get(entry.id)?.count ?? 0 : undefined,
      introductionPosition:entry.introductionPosition,initialAppearance:entry.initialAppearance,physicalTraits:entry.physicalTraits,
      appearanceSummary:entry.appearanceSummary,appearancePosition:entry.appearancePosition ?? (entry.mentions[0]?.physicalDescription ? entry.mentions[0]?.chapterPosition : undefined),
      currentDescription:entry.storyStatus && entry.storyStatus.position>=(entry.mentions[0]?.chapterPosition || 0) ? entry.storyStatus.text : undefined,
      aliases: JSON.parse(entry.aliasesJson || '[]'), romanization:entry.romanization, romanizationLabel:entry.romanizationLabel, gender:entry.gender, nameHistory:entry.nameHistory,
      // Keep the compact romanized label for clients that use it. The wiki shows the full text
      // with the pronunciation in its header. Both use the same reading boundary.
      fullDescription: entry.type==='CHARACTER' ? undefined : entry.localizedDescription || entry.mentions[0]?.description,
      description: brief(entry,entry.localizedDescription || entry.mentions[0]?.description || ''), physicalDescription: entry.physicalDescription || entry.mentions[0]?.physicalDescription || '', firstPosition: entry.firstPosition,
      lastPosition: entry.mentions[0]?.chapterPosition || entry.firstPosition,
      nameCollision: (collisionCounts.get(`${entry.type}:${(entry.translatedName || '').toLocaleLowerCase().replace(/[^a-z0-9\u3400-\u9fff]/g, '')}`) || 0) > 1
    }))
  }
}
