import prisma from '../lib/prisma'
import { completedPosition } from '../../shared/utils/dictionary'
import { skinKnownAt } from './dictionary/skin-evidence'

type ArtJob = { id:string, novelId:string|null, type:string, payload:string|null }
type Subject = { skinId:string, action:'Generate'|'Revision'|'Avatar'|'Review' }

export function artSubject(payload:string|null):Subject|undefined {
  if (!payload) return
  if (!payload.startsWith('{')) return {skinId:payload,action:'Generate'}
  try {
    const data=JSON.parse(payload)
    for (const [key,action] of [['redesignSkin','Revision'],['portraitFromSkin','Avatar'],['reviewSkin','Review']] as const) {
      if (typeof data[key]==='string' && data[key]) return {skinId:data[key],action}
    }
  } catch { /* Older or incomplete jobs keep their generic subtitle. */ }
}

// Resolve the visible queue page in one query. A revision can outlive a
// rewind, so apply the same evidence boundary as the image endpoint.
export async function characterArtLabels(jobs:ArtJob[]) {
  const labels=new Map<string, Subject & {name:string,position:number}>()
  const subjects=jobs.flatMap(job=>{
    const subject=job.type==='GENERATE_CHARACTER_IMAGE' && artSubject(job.payload)
    return subject ? [{job,subject}] : []
  })
  if (!subjects.length) return labels
  const ids=JSON.stringify([...new Set(subjects.map(s=>s.subject.skinId))])
  const rows=await prisma.$queryRaw<{
    id:string, novelId:string, name:string, position:bigint, visibleAt:bigint, chapter:bigint, progress:number
  }[]>`
    SELECT k.id,p.novelId,COALESCE(NULLIF(TRIM(e.translatedName),''),e.originalName) AS name,
      k.introducedAtPosition AS position,MAX(p.firstPosition,e.firstPosition,${skinKnownAt}) AS visibleAt,
      c.position AS chapter,r.position AS progress
    FROM CharacterSkin k JOIN CharacterVisualProfile p ON p.id=k.profileId
    JOIN EncyclopediaEntry e ON e.id=p.entryId AND e.novelId=p.novelId
    JOIN ReadingProgress r ON r.novelId=p.novelId
    JOIN Chapter c ON c.id=r.chapterId AND c.novelId=p.novelId
    WHERE p.excluded=0 AND k.id IN (SELECT value FROM json_each(${ids}))`
  const visible=new Map(rows.filter(row=>Number(row.visibleAt)<=completedPosition({
    chapter:{position:Number(row.chapter)},position:row.progress
  })).map(row=>[row.id,row]))
  for (const {job,subject} of subjects) {
    const row=visible.get(subject.skinId)
    if (row && row.novelId===job.novelId) labels.set(job.id,{...subject,name:row.name,position:Number(row.position)})
  }
  return labels
}
