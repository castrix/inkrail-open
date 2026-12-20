import { Prisma } from '@prisma/client'
import { createError } from 'h3'
import prisma from '../../lib/prisma'
import { completedPosition, type ReaderSkin } from '../../../shared/utils/dictionary'

// Older manual portraits used the latest mention as their image prompt even
// when labelled "first appearance". Do not reveal the portrait or its text
// until the first mention that actually supports that description.
// k = CharacterSkin, p = CharacterVisualProfile
export const skinKnownAt=Prisma.sql`CASE WHEN k.origin='MANUAL'
  THEN MAX(k.introducedAtPosition, COALESCE((
    SELECT MIN(m.chapterPosition) FROM EncyclopediaMention m
    WHERE m.entryId=p.entryId AND m.description<>'' AND m.description=k.description
  ),k.introducedAtPosition), COALESCE((
    SELECT MIN(m.chapterPosition) FROM EncyclopediaMention m
    WHERE m.entryId=p.entryId AND length(m.description)>=24 AND instr(k.prompt,m.description)>0
  ),k.introducedAtPosition)) ELSE k.introducedAtPosition END`

export async function skinBoundaries(novelId:string,entryId?:string) {
  const dates=await prisma.$queryRaw<{id:string,position:number|bigint}[]>(Prisma.sql`
    SELECT k.id, ${skinKnownAt} AS position FROM CharacterSkin k
    JOIN CharacterVisualProfile p ON p.id=k.profileId
    WHERE p.novelId=${novelId} ${entryId ? Prisma.sql`AND p.entryId=${entryId}` : Prisma.empty}`)
  const map=new Map(dates.map(row=>[row.id,Number(row.position)]))
  return (skin:{id:string,introducedAtPosition:number})=>map.get(skin.id) ?? skin.introducedAtPosition
}

// A cached link or an earlier selection can outlive a progress rewind.
// Check both the profile's debut and the actual evidence date on every use.
export async function skinForReader(id:string) {
  const skin=await prisma.characterSkin.findUnique({where:{id},select:{
    id:true,profileId:true,status:true,introducedAtPosition:true,
    imagePath:true,optimizedPath:true,fullBodyPath:true,fullBodyOptimizedPath:true,
    profile:{select:{
      novelId:true,entryId:true,excluded:true,firstPosition:true,entry:{select:{firstPosition:true}},
      novel:{select:{readingProgress:{select:{position:true,chapter:{select:{position:true}}}}}}
    }}
  }})
  if (!skin || skin.profile.excluded) throw createError({statusCode:404,statusMessage:'Skin not found'})
  const {profile}=skin
  const through=completedPosition(profile.novel.readingProgress)
  const knownAt=await skinBoundaries(profile.novelId,profile.entryId)
  if (Math.max(profile.firstPosition,profile.entry.firstPosition,knownAt(skin))>through)
    throw createError({statusCode:423,statusMessage:'Skin locked'})
  return skin
}

type VisibleRow={id:string,entryId:string,name:string,description:string|null,introducedAtPosition:number,
  updatedAt:Date,fullBodyPath:string|null}

// Filter at the same cut-off as the prose, before sending any thumbnail,
// name or caption. A saved selection can only refer to this safe set.
export async function readerSkinLookup(novelId:string,through:number) {
  const [rows,counts]=through>0 ? await Promise.all([prisma.$queryRaw<VisibleRow[]>`
    SELECT k.id,p.entryId,k.name,k.description,k.introducedAtPosition,k.updatedAt,k.fullBodyPath
    FROM CharacterVisualProfile p JOIN CharacterSkin k ON p.id=k.profileId
    WHERE p.novelId=${novelId} AND p.excluded=0 AND p.firstPosition<=${through}
    AND k.status='APPROVED' AND k.imagePath IS NOT NULL AND k.introducedAtPosition<=${through}
    AND ${skinKnownAt}<=${through}
    ORDER BY k.introducedAtPosition,k.updatedAt,k.id`,
    // A future design can be scanned but not rendered yet. Count it without
    // loading any future ids, labels, release positions or artwork.
    prisma.$queryRaw<{entryId:string,total:bigint}[]>`
      SELECT p.entryId, COUNT(*) AS total
      FROM CharacterVisualProfile p JOIN CharacterSkin k ON p.id=k.profileId
      WHERE p.novelId=${novelId} AND p.excluded=0 AND p.firstPosition<=${through}
        AND k.status<>'DISMISSED' AND ${skinKnownAt}>${through}
      GROUP BY p.entryId`
  ]) : [[],[]] as const
  const locked=new Map(counts.map(row=>[row.entryId,Number(row.total)]))
  const index=new Map<string,VisibleRow[]>()
  for(const row of rows) {
    const bucket=index.get(row.entryId) || []
    bucket.push(row)
    index.set(row.entryId,bucket)
  }
  return (sameBody:Iterable<string>)=>{
    const known=Array.from(sameBody)
    const visible=known.flatMap(id=>index.get(id) || [])
    const lockedSkinCount=known.reduce((sum,id)=>sum+(locked.get(id) || 0),0)
    if(!visible.length) return {avatarUrl:null,fullBodyImageUrl:null,lockedSkinCount}
    visible.sort((a,b)=>a.introducedAtPosition-b.introducedAtPosition || a.updatedAt.getTime()-b.updatedAt.getTime())
    const skinChoices:ReaderSkin[]=visible.map(k=>{
      const url='/api/character-visuals/skins/'+k.id+'/image?'
      const version='v='+k.updatedAt.getTime()
      return {id:k.id,entryId:k.entryId,name:k.name,description:k.description || '',position:k.introducedAtPosition,
        avatarUrl:url+version,fullBodyImageUrl:k.fullBodyPath ? url+'view=full&'+version : null}
    })
    const {name,description,position,avatarUrl,fullBodyImageUrl}=skinChoices.at(-1)!
    return {skinChoices,latestSkin:{name,description,position},avatarUrl,fullBodyImageUrl,lockedSkinCount}
  }
}
