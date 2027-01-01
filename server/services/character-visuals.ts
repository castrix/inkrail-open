import { beginJob, checkCancellation, finishCancellation, withCancellation } from './job-cancellation'
import { copyFile, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import sharp from 'sharp'
import { createError } from 'h3'
import prisma from '~/server/lib/prisma'
import { sha256 } from '~/server/utils/content'
import { runAgent, translationConfig } from './translation'
import { characterSkinPath, dataRoot, writeAtomic } from './storage'
import { identityAngle, portraitPrompt, routeImages, routePortrait } from './ai/images'
import { agentWaiting, jobFailure } from './job-error'
import { dictionaryMode } from './dictionary/store'
import { dictionaryView } from './dictionary/identity'
import { sourceSpellings } from './dictionary/names'
import { worldAt } from './dictionary/world'
import { scanVisualTimeline, type SkinProposal } from './dictionary/visual-scan'
import { costumeResearch, detailDirection, faceReference, outfitDirection, supportingLines } from './dictionary/outfit'
import { targetFor } from './dictionary/language'
import { skinBoundaries } from './dictionary/skin-evidence'
import { completedPosition } from '../../shared/utils/dictionary'
import { skinScanPayload, skinScanProfile } from '../../shared/utils/job-payload'
import { checkImagePair, hasLocalReview, reviewIllustration, VisualMismatch } from './dictionary/skin-review'
import { chapterDirection, prepareIllustration, withIllustrationRecord, type IllustrationBrief } from './dictionary/illustration-brief'
import type { PosePlan } from './dictionary/pose'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

export async function refreshCharacterCandidates(novelId: string) {
  const progress = await prisma.readingProgress.findUnique({ where: { novelId }, include: { chapter: true } })
  const through = completedPosition(progress)
  if (!through) return []
  const entries = await prisma.encyclopediaEntry.findMany({
    where: { novelId, type: 'CHARACTER', firstPosition: { lte: through } },
    include: { mentions: { where: { chapterPosition: { lte: through } }, orderBy: { chapterPosition: 'asc' } } }
  })
  const ranked = entries.map(entry => {
    const positions = [...new Set(entry.mentions.map(item => item.chapterPosition))]
    const last = positions.at(-1) || entry.firstPosition
    const span = Math.max(0, last - entry.firstPosition)
    const recency = Math.max(0, 5 - (through - last))
    return { entry, count: positions.length, last, score: positions.length * 10 + span * 0.4 + recency }
  }).sort((a, b) => b.score - a.score)
  await prisma.$transaction(ranked.map((item, index) => prisma.characterVisualProfile.upsert({
    where: { entryId: item.entry.id },
    create: { novelId, entryId: item.entry.id, importanceScore: item.score, mentionedChapterCount: item.count, firstPosition: item.entry.firstPosition, lastPosition: item.last, evidenceThroughPosition: through, status: index < 2 && item.count >= 2 ? 'SUGGESTED' : 'CANDIDATE' },
    update: { importanceScore: item.score, mentionedChapterCount: item.count, firstPosition: item.entry.firstPosition, lastPosition: item.last, evidenceThroughPosition: through }
  })))
  return prisma.characterVisualProfile.findMany({ where: { novelId }, include: { entry: true, skins: { orderBy: { introducedAtPosition: 'asc' } } }, orderBy: { importanceScore: 'desc' } })
}

export function initialSkinPrompt(name: string, originalName: string, description: string, preserveReference = false) {
  return [
    '$imagegen Create a matched pair of illustrations for the same character. Save the square close-up as character.png and the portrait-oriented full-body view as character-full.png in the current working directory.',
    `Character: ${name || originalName}. Follow the setting and period of the original story. Spoiler-safe known context: ${description || 'recurring central character'}.`,
    'Ground this design in the character’s documented features at this stage. Keep age, eyes, hair, face, build and skin consistent with this stage. When a detail is unknown, make a restrained artistic choice that fits the story and works across later designs. Keep the character fully clothed in an age-appropriate, nonsexual outfit.',
    'Series art direction: a richly painted, semi-realistic novel illustration with natural human facial and body proportions, expressive eyes of natural size, sculpted light, subtle brush texture in skin and hair, and finely observed materials. Maintain the same rendering technique across the book. Avoid oversized cartoon eyes, cel shading, flat graphic outlines and photorealism. Respect nonhuman anatomy when established.',
    ...(preserveReference ? ['Use the earlier portrait for facial identity only. Its close crop provides no information about height, head size relative to the body, or camera framing. Illustrate the same person in a new moment. Apply the current design and respect changes in age, physique, hair, eyes and features as the story progresses. Earlier ages refer to earlier scenes. Never carry over temporary scratches, mud, stains, blood, wounds or weathering from a prior scene unless explicitly required now. Use the current expression, lighting and setting. Make this silhouette and signature equipment distinct.'] : []),
    'Close-up: polished illustrated character design, head-and-shoulders three-quarter portrait, refined linework, cinematic lighting, centered face readable as a small mobile avatar.',
    'Full body: preserve the exact same identity, apparent age, hair, outfit, colors, and rendering style; show head to boots in an elegant relaxed standing pose with a readable silhouette and restrained atmospheric backdrop.',
    'Use the story’s documented culture, era, tailoring, materials and technology. Establish a coherent neckline, closure and sleeve construction from the local wardrobe and occupation. A generic robe does not establish a particular culture. Carry over established tailoring when unspecified. Do not import historical costume cues from the writing system, name or art style. No text, logo, watermark, border, extra characters or photorealism.'
  ].join('\n\n')
}

export async function visualEvidence(novelId:string, entryId:string, through:number) {
  if (dictionaryMode()!=='consistent') return null
  const entries=await prisma.encyclopediaEntry.findMany({where:{novelId,type:'CHARACTER',firstPosition:{lte:through}}})
  const entry=(await dictionaryView(novelId,through,entries,true)).find(e=>e.id===entryId)
  if (!entry) return null
  const [latest,previous]=await Promise.all([
    prisma.encyclopediaMention.findFirst({where:{entryId,chapterPosition:{lte:through}},orderBy:{chapterPosition:'desc'}}),
    prisma.encyclopediaMention.findFirst({where:{entryId,chapterPosition:{lte:through},physicalDescription:{not:''}},orderBy:{chapterPosition:'desc'}})
  ])
  const gender=entry.gender && entry.gender!=='unknown' ? 'Gender: '+entry.gender : ''
  const traits=entry.physicalTraits?.description
  const appearance=entry.physicalDescription || previous?.physicalDescription
  const physical=[traits && 'Established physical identity at this stage (keep every visible trait): '+traits,
    appearance!==traits ? appearance : undefined].filter((s):s is string=>!!s)
  const world=await worldAt(novelId,through)
  const grounded=[gender,...physical,entry.storyStatus && entry.storyStatus.position>=(latest?.chapterPosition || 0) ? entry.storyStatus.text : latest?.description,world?.setting && 'Story world: '+world.setting,
    entry.outfitContext?.setting && 'Local material culture: '+entry.outfitContext.setting,
    (entry.outfitContext?.tailoring || world?.attire) && 'Local wardrobe for this stage (design guidance only, respect the described outfit): '+(entry.outfitContext?.tailoring || world?.attire)].filter((s):s is string=>!!s)
  return { name:entry.translatedName || entry.originalName, grounded, traits:[gender,...physical].filter((v):v is string=>!!v),
    stage:{introduced:entry.introductionPosition || entry.firstPosition,skin:through,base:entry.initialAppearance,current:entry.physicalTraits},
    spellings:sourceSpellings(entry), history:entry.nameHistory || [],through }
}

// Later skin artwork never defines an earlier face. Prefer the first verified
// likeness, even when many intermediate designs have already been rendered.
export function basePortrait<T extends {introducedAtPosition:number,changeType?:string|null,isDefault:boolean}>(approved:T[],base?:number) {
  const sorted=approved.filter(s=>!base || s.introducedAtPosition>=base)
    .sort((a,b)=>a.introducedAtPosition-b.introducedAtPosition)
  return sorted.find(s=>s.introducedAtPosition===base) || sorted.find(s=>s.changeType==='INITIAL' || s.isDefault) || sorted[0]
}

export async function queueCharacterImage(entryId: string) {
  const profile = await prisma.characterVisualProfile.findUnique({ where: { entryId }, include: { entry: { include: { mentions: { orderBy: { chapterPosition: 'desc' }, take: 1 } } }, skins: true } })
  if (!profile) throw createError({ statusCode: 404, statusMessage: 'Refresh character candidates first' })
  if (dictionaryMode()==='consistent') {
    const first=profile.skins.filter(s=>s.origin==='DETECTED' && s.status!=='DISMISSED')
      .sort((a,b)=>a.introducedAtPosition-b.introducedAtPosition)[0]
    if (!first || first.changeType!=='INITIAL') return queueCharacterSkinDetection(entryId,true)
    return queueDetectedSkinImages({skinIds:[first.id]})
  }
  const reference = profile.skins.find(skin => skin.isDefault && skin.status === 'APPROVED' && skin.imagePath) || profile.skins.find(skin => skin.status === 'APPROVED' && skin.imagePath)
  const evidence=await visualEvidence(profile.novelId,entryId,profile.skins.length ? profile.evidenceThroughPosition : profile.firstPosition)
  const prompt = initialSkinPrompt(evidence?.name || profile.entry.translatedName || profile.entry.originalName, profile.entry.originalName, evidence ? evidence.grounded.join(' ') : [profile.entry.mentions[0]?.description, profile.entry.mentions[0]?.physicalDescription].filter(Boolean).join(' '), Boolean(reference))
  const description = (evidence ? evidence.grounded.join(' ') : profile.entry.mentions[0]?.description) || 'Initial known appearance'
  const skin = await prisma.characterSkin.create({ data: { profileId: profile.id, name: profile.skins.length ? `Skin ${profile.skins.length + 1}` : 'First appearance', introducedAtPosition: profile.skins.length ? profile.evidenceThroughPosition : profile.firstPosition, description, prompt, status: 'QUEUED', isDefault: !profile.skins.length, origin: 'MANUAL' } })
  await prisma.characterVisualProfile.update({ where: { id: profile.id }, data: { status: 'QUEUED', error: null } })
  const job = await prisma.scrapeJob.create({ data: { novelId: profile.novelId, type: 'GENERATE_CHARACTER_IMAGE', payload: skin.id, total: 1, priority: 20 } })
  return { job, skin }
}

export async function queueCharacterSkinDetection(entryId: string, generateInitial=false) {
  const profile = await prisma.characterVisualProfile.findUnique({ where: { entryId } })
  if (!profile) throw createError({ statusCode: 404, statusMessage: 'Refresh character candidates first' })
  const active = await prisma.scrapeJob.findFirst({ where: { type: 'DETECT_CHARACTER_SKINS', payload:{in:[profile.id,skinScanPayload(profile.id,true)]}, status: { in: ['PENDING', 'RUNNING', 'CANCEL_REQUESTED'] } } })
  if (active) return { job: active, queued: false }
  await prisma.characterVisualProfile.update({ where: { id: profile.id }, data: { skinDetectionStatus: 'QUEUED', skinDetectionError: null } })
  const job = await prisma.scrapeJob.create({ data: { novelId: profile.novelId, type: 'DETECT_CHARACTER_SKINS', payload: skinScanPayload(profile.id,generateInitial), total: 1, priority: 15 } })
  return { job, queued: true }
}

export async function queueDetectedSkinImages(options: { skinIds?: string[], entryId?: string, scope?: string }) {
  const where: any = { status: { in: ['PROPOSED', 'FAILED'] } }
  if (options.skinIds?.length) where.id = { in: options.skinIds }
  else if (options.entryId) where.profile = { entryId: options.entryId }
  else throw createError({ statusCode: 400, statusMessage: 'Choose a character or one or more skins' })
  const enhanced=dictionaryMode()==='consistent'
  const available=await prisma.characterSkin.findMany({where,include:{profile:{select:{novelId:true,
    novel:{select:{readingProgress:{select:{position:true,chapter:{select:{position:true}}}}}},
    skins:{where:{origin:'DETECTED',changeType:'INITIAL',status:{not:'DISMISSED'}},orderBy:{introducedAtPosition:'asc'},take:1,
      select:{id:true,introducedAtPosition:true,status:true}}
  }}},orderBy:{introducedAtPosition:'asc'}})
  const skins=available.filter(s=>(!enhanced && options.scope!=='unlocked') ||
    s.introducedAtPosition<=completedPosition(s.profile.novel.readingProgress))
  if (!skins.length) return { queued: 0 }
  if (enhanced) for (const skin of skins) {
    const first=skin.profile.skins[0]
    if (first && first.introducedAtPosition<skin.introducedAtPosition && ['PROPOSED','FAILED'].includes(first.status)
      && !skins.some(s=>s.id===first.id))
      throw createError({statusCode:409,statusMessage:'Include the first look to establish the face for later skins.'})
  }
  return prisma.$transaction(async tx=>{
    let queued=0
    for (const skin of skins) {
      const claim=await tx.characterSkin.updateMany({where:{id:skin.id,status:{in:['PROPOSED','FAILED']}},data:{status:'QUEUED',error:null}})
      if (!claim.count) continue
      await tx.scrapeJob.create({data:{novelId:skin.profile.novelId,type:'GENERATE_CHARACTER_IMAGE',payload:skin.id,total:1,priority:20}})
      queued++
    }
    return {queued}
  })
}

const SKIN_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { proposals: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
    introducedAtPosition: { type: 'integer' }, name: { type: 'string' }, description: { type: 'string' },
    changeType: { type: 'string' }, confidence: { type: 'number' }, evidence: { type: 'array', items: { type: 'string' } }
  }, required: ['introducedAtPosition', 'name', 'description', 'changeType', 'confidence', 'evidence'] } } }, required: ['proposals']
}

export async function processCharacterSkinDetectionJob(jobId: string) {
  const job = await beginJob(jobId)
  if (!job) return
  if (!job.payload) throw new Error('Skin detection job has no profile')
  const profileId=skinScanProfile(job.payload)
  const generateInitial=profileId!==job.payload
  const profile = await prisma.characterVisualProfile.findUniqueOrThrow({ where: { id: profileId }, include: { entry: true, novel: true, skins: true } })
  const workdir = resolve(dataRoot(), 'character-skin-detection', job.id)
  try {
    await prisma.characterVisualProfile.update({ where: { id: profile.id }, data: { skinDetectionStatus: 'RUNNING', skinDetectionError: null } })
    await mkdir(workdir, {recursive:true})
    const legacyScan=async()=>{
      const chapters = await prisma.chapter.findMany({ where: { novelId: profile.novelId, scrapeStatus: 'COMPLETED', sourcePath: { not: null } }, orderBy: { position: 'asc' }, select: { position: true, sourcePath: true } })
      const identity=await visualEvidence(profile.novelId,profile.entryId,chapters.at(-1)?.position || profile.evidenceThroughPosition)
      const aliases = identity?.spellings ?? [profile.entry.originalName, ...JSON.parse(profile.entry.aliasesJson || '[]')].filter(Boolean)
      const visualWords = /衣|袍|裙|甲|髮|发|眸|眼|容貌|面容|模樣|样貌|外貌|白髮|白发|黑髮|黑发|紅衣|红衣|白衣|青衣|紫衣|金袍|帝袍|龍袍|龙袍|面具|斗笠|易容|化身|分身|形態|形态|鎧|铠|冠|傷|伤|疤|老去|少年|青年/
      const observations: string[] = []
      for (const [index,chapter] of chapters.entries()) {
        if (index % 50 === 0) await checkCancellation(job.id)
        const source = await readFile(chapter.sourcePath!, 'utf8').catch(() => '')
        for (const paragraph of source.split(/\r?\n\s*\r?\n/)) {
          const linked=identity?.history.some(link=>!link.newBody && chapter.position>=link.position && paragraph.includes(link.originalName))
          if ((linked || aliases.some((name: string) => paragraph.includes(name))) && visualWords.test(paragraph)) observations.push(`[Chapter ${chapter.position}] ${paragraph.replace(/^#+\s*/, '').slice(0, 700)}`)
          if (observations.length >= 220) break
        }
        if (observations.length >= 220) break
      }
      await mkdir(workdir, { recursive: true })
      await writeAtomic(resolve(workdir, 'schema.json'), JSON.stringify(SKIN_SCHEMA))
      const target = translationConfig().targetLanguage
      const prompt = `Analyze the original source excerpts for ${profile.entry.originalName}. Identify only visually meaningful, persistent character designs or transformations suitable as distinct illustration skins. Ignore mood, lighting, dirt, brief damage, and ordinary one-off clothing. Existing skins occur at chapters: ${profile.skins.map(s => s.introducedAtPosition).join(', ') || 'none'}. Return concise spoiler-free ${target} names and visual descriptions. Names and descriptions must be fully written in ${target} with no untranslated source fragments. Quote the original language only for evidence. The introduction position must be the earliest exact excerpt that establishes the design. Evidence should be short verbatim excerpts. Do not describe plot outcomes.\n\n${observations.join('\n\n')}`
      await runAgent(workdir, prompt, job.id)
      await checkCancellation(job.id)
      return JSON.parse(await readFile(resolve(workdir, 'result.json'), 'utf8')) as { proposals: SkinProposal[] }
    }
    const scan=dictionaryMode()==='consistent' ? await scanVisualTimeline(profile,workdir,job.id,runAgent) : null
    const result=scan || await legacyScan()
    await checkCancellation(job.id)
    let created = 0
    // An older scan may have mistaken a later recollection for the debut.
    // Reconcile only unrendered, unqueued suggestions. Never discard user
    // choices or the approved pair while a corrected design is being rendered.
    const replaceable=scan?.complete && scan.observations ? profile.skins.filter(s=>s.origin==='DETECTED' && s.status==='PROPOSED' &&
      !s.imagePath && !s.fullBodyPath && s.introducedAtPosition<=scan.through) : []
    const occupiedPositions = profile.skins.filter(s=>!replaceable.includes(s) && (s.status!=='DISMISSED' || s.origin==='DETECTED'))
      .map(skin => ({ position: skin.introducedAtPosition, changeType: skin.changeType, isDefault: skin.isDefault }))
    const retained=new Set<string>()
    for (const proposal of result.proposals || []) {
      if (!Number.isInteger(proposal.introducedAtPosition) || proposal.introducedAtPosition < 1) continue
      const normalizedType = proposal.changeType.toUpperCase()
      if (occupiedPositions.some(item => item.position===proposal.introducedAtPosition || Math.abs(item.position - proposal.introducedAtPosition) <= 1 && (item.isDefault || item.changeType === normalizedType))) continue
      const detectionKey = sha256(`${profile.id}:${proposal.introducedAtPosition}:${proposal.changeType.toUpperCase()}`)
      const displayName = scan?.display || profile.entry.translatedName || profile.entry.originalName
      const localizedName = proposal.name.replaceAll(profile.entry.originalName, displayName)
      const localizedDescription = proposal.description.replaceAll(profile.entry.originalName, displayName)
      const prompt = initialSkinPrompt(displayName, profile.entry.originalName, localizedDescription, true)
      const existing = await prisma.characterSkin.findUnique({ where: { detectionKey } })
      const data={name:localizedName,description:localizedDescription,confidence:Math.max(0,Math.min(1,proposal.confidence)),evidenceJson:JSON.stringify(proposal.evidence || []),prompt}
      if (!existing) {
        await prisma.characterSkin.create({data:{...data,profileId:profile.id,introducedAtPosition:proposal.introducedAtPosition,
          changeType:normalizedType,detectionKey,origin:'DETECTED',status:'PROPOSED'}})
        created++
      } else if (replaceable.some(s=>s.id===existing.id)) {
        await prisma.characterSkin.updateMany({where:{id:existing.id,status:'PROPOSED',updatedAt:existing.updatedAt},data})
        retained.add(existing.id)
      }
      occupiedPositions.push({position:proposal.introducedAtPosition,changeType:normalizedType,isDefault:false})
    }
    await prisma.$transaction(async tx=>{
      for (const s of replaceable.filter(s=>!retained.has(s.id))) await tx.characterSkin.deleteMany({where:{
        id:s.id,status:'PROPOSED',updatedAt:s.updatedAt,imagePath:null,fullBodyPath:null
      }})
      if (generateInitial && scan) {
        const first=await tx.characterSkin.findFirst({where:{profileId,origin:'DETECTED',changeType:'INITIAL',status:{not:'DISMISSED'},
          introducedAtPosition:{lte:scan.through}},orderBy:{introducedAtPosition:'asc'}})
        if (first && ['PROPOSED','FAILED'].includes(first.status)) {
          await tx.characterSkin.update({where:{id:first.id},data:{status:'QUEUED',error:null}})
          await tx.scrapeJob.create({data:{novelId:profile.novelId,type:'GENERATE_CHARACTER_IMAGE',payload:first.id,total:1,priority:20}})
        }
      }
      await tx.characterVisualProfile.update({where:{id:profile.id},data:{skinDetectionStatus:'COMPLETED',...(scan ? {evidenceThroughPosition:scan.through,lastPosition:scan.last} : {}),skinDetectedAt:new Date(),skinDetectionError:null}})
      await tx.scrapeJob.update({where:{id:job.id,status:'RUNNING'},data:{status:'COMPLETED',progress:1,completedAt:new Date(),error:created || generateInitial ? null : 'Scan completed; no new persistent visual changes found.'}})
    })
  } catch (error) {
    if (await finishCancellation(job.id)) return
    const message = error instanceof Error ? error.message : String(error)
    await prisma.$transaction([
      prisma.characterVisualProfile.update({ where: { id: profile.id }, data: { skinDetectionStatus: agentWaiting(error) ? 'QUEUED' : 'FAILED', skinDetectionError: message } }),
      prisma.scrapeJob.update({ where: { id: job.id, status:'RUNNING' }, data: jobFailure(error) })
    ])
    throw error
  } finally { await rm(workdir, { recursive: true, force: true }).catch(() => undefined) }
}

// Keep the published pair available throughout an avatar correction. A failed
// or cancelled render must never replace the existing images.
export async function queueSkinRevision(skinId:string, revision:'portrait'|'outfit'|'detail'|'audit',feedback?:string) {
  const skin=await prisma.characterSkin.findFirstOrThrow({where:{id:skinId,status:'APPROVED',fullBodyPath:{not:null}},include:{profile:true}})
  const lookup=revision==='portrait' ? {portraitFromSkin:skin.id} : revision==='audit' ? {reviewSkin:skin.id} : {redesignSkin:skin.id}
  const payload=JSON.stringify({...lookup,...(revision==='detail'?{detail:true}:{}),feedback:feedback?.trim().slice(0,700) || undefined})
  return prisma.$transaction(async tx=>{
    const active=await tx.scrapeJob.findFirst({where:{type:'GENERATE_CHARACTER_IMAGE',novelId:skin.profile.novelId,
      payload:{startsWith:JSON.stringify(lookup).slice(0,-1)},status:{in:['RUNNING','PENDING','CANCEL_REQUESTED']}}})
    return active || tx.scrapeJob.create({data:{novelId:skin.profile.novelId,type:'GENERATE_CHARACTER_IMAGE',payload,total:1,priority:20}})
  })
}

// Reinspect a published pair with its original evidence, without rerendering it.
// A newer render or a concurrent dismissal wins over a stale review.
async function auditPublishedSkin(jobId:string,skinId:string) {
  const cwd=resolve(dataRoot(),'character-image-work',jobId)
  try {
    const skin=await prisma.characterSkin.findFirstOrThrow({where:{id:skinId,status:'APPROVED',imagePath:{not:null},fullBodyPath:{not:null}},
      include:{profile:{include:{novel:true}}}})
    await mkdir(cwd,{recursive:true})
    const body=skin.fullBodyOptimizedPath || skin.fullBodyPath!
    const portrait=skin.optimizedPath || skin.imagePath!
    await checkImagePair(body,portrait)
    const evidence=await visualEvidence(skin.profile.novelId,skin.profile.entryId,skin.introducedAtPosition)
    if (!evidence || !hasLocalReview()) throw new Error('Pair review requires consistent identities and a connected vision model')
    const novel=skin.profile.novel
    const {caption:description}=await withCancellation(jobId,signal=>
      reviewIllustration(cwd,body,portrait,signal,skin,novel,targetFor(novel.targetLanguage),evidence.name,evidence.traits))
    await prisma.$transaction([
      prisma.characterSkin.update({where:{id:skinId,status:'APPROVED',updatedAt:skin.updatedAt},data:{description}}),
      prisma.scrapeJob.update({where:{id:jobId,status:'RUNNING'},data:{status:'COMPLETED',progress:1,completedAt:new Date(),error:null}})
    ])
  } catch(error) {
    if (await finishCancellation(jobId)) return
    await prisma.scrapeJob.updateMany({where:{id:jobId,status:'RUNNING'},data:jobFailure(error)})
    throw error
  } finally { await rm(cwd,{recursive:true,force:true,maxRetries:3}).catch(()=>undefined) }
}

async function renderPortrait(jobId:string,skinId:string) {
  const dir=resolve(dataRoot(),'character-image-work',jobId)
  try {
    const skin=await prisma.characterSkin.findFirstOrThrow({where:{id:skinId,status:'APPROVED',fullBodyPath:{not:null}},include:{profile:{include:{novel:true}}}})
    await mkdir(dir,{recursive:true})
    await writeAtomic(resolve(dir,'prompt.txt'),portraitPrompt)
    await withCancellation(jobId,signal=>routePortrait(dir,skin.fullBodyPath!,signal))
    await checkCancellation(jobId)
    const base=skin.id+'.portrait.'+jobId
    const file=(suffix:string,ext:string)=>characterSkinPath(skin.profile.novel,skin.profile.entryId,base+suffix,ext)
    const path=file('','png'),optimized=file('.optimized','webp')
    const original=resolve(dir,'character.png')
    const info=await sharp(await readFile(original)).metadata()
    if (!info.width || !info.height || Math.abs(info.width/info.height-1)>.2) throw new Error('Invalid portrait dimensions')
    await copyFile(original,path)
    await sharp(await readFile(path)).resize({width:512,height:512,fit:'inside',withoutEnlargement:true}).webp({quality:86,effort:5}).toFile(optimized)
    const evidence=await visualEvidence(skin.profile.novelId,skin.profile.entryId,skin.introducedAtPosition)
    const caption=(await reviewRenderedPair(jobId,dir,skin,skin.fullBodyOptimizedPath || skin.fullBodyPath!,optimized,evidence))?.caption
    await checkCancellation(jobId)
    await prisma.$transaction([
      prisma.characterSkin.update({where:{id:skin.id,status:'APPROVED',fullBodyPath:skin.fullBodyPath},data:{
        imagePath:path,optimizedPath:optimized,...(caption?{description:caption}:{}),prompt:skin.prompt+'\n\n'+portraitPrompt,generatedAt:new Date(),error:null}}),
      prisma.scrapeJob.update({where:{id:jobId,status:'RUNNING'},data:{status:'COMPLETED',progress:1,completedAt:new Date(),error:null}})
    ])
  } catch(error) {
    if (await finishCancellation(jobId)) return
    await prisma.scrapeJob.updateMany({where:{id:jobId,status:'RUNNING'},data:jobFailure(error)})
    throw error
  } finally { await rm(dir,{recursive:true,force:true}).catch(()=>undefined) }
}

async function reviewRenderedPair(jobId:string,workdir:string,
  skin:Parameters<typeof reviewIllustration>[4] & {profile:{novel:{id:string,targetLanguage:string}}},
  body:string,avatar:string,evidence:Awaited<ReturnType<typeof visualEvidence>>,baseFace?:string,pose?:PosePlan) {
  await checkImagePair(body,avatar)
  if (!evidence) return
  if (!hasLocalReview()) {
    if (pose?.kind==='inverted') throw new Error('An inverted pose needs a connected vision reviewer.')
    return
  }
  const novel=skin.profile.novel
  try {
    return await withCancellation(jobId,signal=>
      reviewIllustration(workdir,body,avatar,signal,skin,novel,targetFor(novel.targetLanguage),evidence.name,evidence.traits,baseFace,pose))
  } catch (error) {
    if (error instanceof VisualMismatch || pose?.kind==='inverted') throw error
    // Lack of a multimodal reviewer must never bill for a second render.
    await checkCancellation(jobId)
    console.warn('[skin] Visual review unavailable after rendering',jobId)
  }
}

export async function processCharacterImageJob(jobId: string) {
  const job = await beginJob(jobId)
  if (!job) return
  if (!job.payload) throw new Error('Character image job has no skin')
  const revision=job.payload.startsWith('{') ? JSON.parse(job.payload) : null
  if (revision?.reviewSkin) return auditPublishedSkin(job.id,revision.reviewSkin)
  if (revision?.portraitFromSkin) return renderPortrait(job.id,revision.portraitFromSkin)
  const redesign=typeof revision?.redesignSkin==='string'
  const skin = await prisma.characterSkin.findUniqueOrThrow({ where: { id: redesign ? revision.redesignSkin : job.payload, ...(redesign?{status:'APPROVED'}:{}) }, include: { profile: { include: { novel: true, entry: true, skins: true } } } })
  const fileStem=redesign ? skin.id+'.'+job.id : skin.id
  const workdir = resolve(dataRoot(), 'character-image-work', job.id)
  let keepFullBody=false
  try {
    await mkdir(workdir, { recursive: true })
    if (!redesign) await prisma.$transaction([
      prisma.characterSkin.update({ where: { id: skin.id }, data: { status: 'GENERATING', error: null } }),
      prisma.characterVisualProfile.update({ where: { id: skin.profileId }, data: { status: 'GENERATING', error: null } })
    ])
    const evidence=await visualEvidence(skin.profile.novelId,skin.profile.entryId,skin.introducedAtPosition)
    const knownAt=await skinBoundaries(skin.profile.novelId,skin.profile.entryId)
    const approved=skin.profile.skins.filter(item=>item.id!==skin.id && item.status==='APPROVED' && item.imagePath &&
      knownAt(item)<=skin.introducedAtPosition)
    approved.sort((a,b)=>b.introducedAtPosition-a.introducedAtPosition)
    const reference=evidence ? basePortrait(approved,evidence.stage.base?.position) : approved[0]
    if (evidence && skin.origin==='DETECTED' && !reference && skin.profile.skins.some(s=>
      s.changeType==='INITIAL' && s.origin==='DETECTED' && s.introducedAtPosition<skin.introducedAtPosition &&
      s.status!=='DISMISSED')) throw new Error('The first portrait is not ready. Retry it before rendering this look.')
    // On a revision the public description may be a caption of the old
    // artwork. Never turn those artistic choices into original-source facts.
    const context=[...(evidence?.grounded || []),skin.origin==='DETECTED' ? 'Current illustration concept. Follow the verified stage evidence first. '+skin.name+'. '+(redesign?'':skin.description || '') : ''].filter(Boolean)
    const resume=(await readdir(workdir)).includes('character-full.png')
    const detail=redesign && revision.detail===true
    let brief:IllustrationBrief | undefined
    if (evidence && skin.origin==='DETECTED') {
      if (resume) {
        const path=resolve(workdir,'illustration.json')
        if ((await readdir(workdir)).includes('illustration.json')) brief=JSON.parse(await readFile(path,'utf8'))
      } else {
        brief=await prepareIllustration(workdir,job.id,skin.profile.novel,skin.profile.entry.originalName,evidence,reference?.id,runAgent,supportingLines(skin))
      }
      if (brief) {
        const records=chapterDirection(brief)
        context.push(...records)
        evidence.traits.push(...records)
      }
    }
    let caption:string|undefined
    let prompt:string
    if (resume) {
      prompt=await readFile(resolve(workdir,'prompt.txt'),'utf8')
      if (detail) caption=await readFile(resolve(workdir,'caption.txt'),'utf8')
      if (!(await readdir(workdir)).includes('character.png'))
        await withCancellation(job.id,signal=>routePortrait(workdir,resolve(workdir,'character-full.png'),signal,brief?.posePlan))
    } else if (detail) {
      if (!skin.fullBodyPath) throw new Error('No full illustration to refine')
      const edits=await detailDirection(workdir,job.id,skin.profile.novelId,skin,
        targetFor(skin.profile.novel.targetLanguage),context,revision.feedback || '',runAgent)
      prompt=edits.prompt
      caption=edits.caption
      await writeAtomic(resolve(workdir,'prompt.txt'),prompt)
      await writeAtomic(resolve(workdir,'caption.txt'),caption)
      await withCancellation(job.id,signal=>routeImages(workdir,prompt,skin.fullBodyPath,signal))
    } else {
      const guidance=evidence && skin.origin==='DETECTED' ? await outfitDirection(workdir,job.id,context,approved,runAgent,{
        stage:evidence.stage,quotes:supportingLines(skin),items:skin.changeType!=='INITIAL' && (redesign || ['EQUIPMENT','WARDROBE'].includes(skin.changeType))
          ? await costumeResearch(workdir,job.id,skin.profile.novelId,skin,runAgent) : [],
        feedback:redesign ? revision.feedback : undefined
      }) : undefined
      const base=evidence ? initialSkinPrompt(evidence.name,skin.profile.entry.originalName,context.join(' '),Boolean(reference)) : skin.prompt
      prompt=guidance ? [base,guidance.direction].join('\n\n') : base
      if (brief && guidance) {
        brief.posePlan=guidance.posePlan
        await writeAtomic(resolve(workdir,'illustration.json'),JSON.stringify(brief))
      }
      const crop=reference?.imagePath && evidence ? await faceReference(workdir,reference.imagePath) : reference?.imagePath
      const face=guidance && crop
        ? await withCancellation(job.id,signal=>identityAngle(workdir,crop,guidance.posePlan,signal)) : crop
      await writeAtomic(resolve(workdir, 'prompt.txt'), prompt)
      await withCancellation(job.id, signal => routeImages(workdir, prompt, face, signal,guidance?.posePlan))
    }
    await checkCancellation(job.id)
    const files = await readdir(workdir)
    const generated = files.includes('character.png') ? 'character.png' : files.find(file => IMAGE_EXTENSIONS.has(extname(file).toLowerCase()) && !file.includes('full'))
    if (!generated) throw new Error('The image provider returned no portrait')
    const extension = extname(generated).slice(1).toLowerCase()
    const output = characterSkinPath(skin.profile.novel, skin.profile.entryId, fileStem, extension)
    await mkdir(resolve(output, '..'), { recursive: true })
    await copyFile(resolve(workdir, generated), output)
    const optimized = characterSkinPath(skin.profile.novel, skin.profile.entryId, `${fileStem}.optimized`, 'webp')
    await sharp(await readFile(output)).resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82, effort: 5 }).toFile(optimized)
    const fullBodyGenerated = files.includes('character-full.png') ? 'character-full.png' : files.find(file => IMAGE_EXTENSIONS.has(extname(file).toLowerCase()) && file.includes('full'))
    let fullBodyPath: string | null = null
    let fullBodyOptimizedPath: string | null = null
    if (fullBodyGenerated) {
      const fullExtension = extname(fullBodyGenerated).slice(1).toLowerCase()
      fullBodyPath = characterSkinPath(skin.profile.novel, skin.profile.entryId, `${fileStem}.full`, fullExtension)
      fullBodyOptimizedPath = characterSkinPath(skin.profile.novel, skin.profile.entryId, `${fileStem}.full.optimized`, 'webp')
      await copyFile(resolve(workdir, fullBodyGenerated), fullBodyPath)
      await sharp(await readFile(fullBodyPath)).resize({ width: 768, height: 1152, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82, effort: 5 }).toFile(fullBodyOptimizedPath)
    }
    if ((redesign || brief) && !fullBodyPath) throw new Error('A revision requires the complete illustration pair')
    const audit=fullBodyOptimizedPath ? await reviewRenderedPair(job.id,workdir,skin,fullBodyOptimizedPath,optimized,evidence,
      brief?.referenceSkinId ? reference?.optimizedPath || reference?.imagePath || undefined : undefined,brief?.posePlan) : undefined
    caption=audit?.caption || caption
    const evidenceJson=brief ? withIllustrationRecord(skin.evidenceJson,brief,!!audit,audit?.proportions) : skin.evidenceJson
    await checkCancellation(job.id)
    const identityEvidence = await prisma.encyclopediaMention.findFirst({
      where: { entryId: skin.profile.entryId, chapterPosition: { lte: skin.introducedAtPosition } }, orderBy: { chapterPosition: 'desc' }
    })
    const identity = {
      grounded: evidence ? evidence.grounded : [identityEvidence?.description, identityEvidence?.physicalDescription].filter(Boolean),
      interpreted: ['Visual details not explicitly established by the original text'],
      evidenceThroughPosition: evidence?.through || identityEvidence?.chapterPosition || skin.introducedAtPosition
    }
    const generatedAt = new Date()
    await prisma.$transaction([
      prisma.characterSkin.update({ where: { id: skin.id, ...(redesign ? {status:'APPROVED',fullBodyPath:skin.fullBodyPath} : {}) }, data: { prompt,evidenceJson, ...(caption?{description:caption}:{}), status: 'APPROVED', imagePath: output, optimizedPath: optimized, fullBodyPath, fullBodyOptimizedPath, generatedAt, approvedAt: generatedAt, error: fullBodyPath ? null : 'Close-up generated; full-body companion was not created.' } }),
      prisma.characterVisualProfile.update({ where: { id: skin.profileId }, data: { status: 'APPROVED', visualIdentityJson: JSON.stringify(identity), error: null } }),
      prisma.scrapeJob.update({ where: { id: job.id, status:'RUNNING' }, data: { status: 'COMPLETED', progress: 1, completedAt: new Date(), error:null } })
    ])
  } catch (error) {
    if (await finishCancellation(job.id)) return
    const message = error instanceof Error ? error.message : String(error)
    const status = agentWaiting(error) ? 'QUEUED' : 'FAILED'
    // Reuse the same illustration, including after the provider quota resets.
    keepFullBody=agentWaiting(error) && (await readdir(workdir).catch(()=>[] as string[])).includes('character-full.png')
    if (redesign) {
      await prisma.scrapeJob.updateMany({where:{id:job.id,status:'RUNNING'},data:jobFailure(error)})
      throw error
    }
    await prisma.$transaction([
      prisma.characterSkin.update({ where: { id: skin.id }, data: { status, error: message } }),
      prisma.characterVisualProfile.update({ where: { id: skin.profileId }, data: { status, error: message } }),
      prisma.scrapeJob.update({ where: { id: job.id, status:'RUNNING' }, data: jobFailure(error) })
    ])
    throw error
  } finally {
    if (!keepFullBody) await rm(workdir, { recursive: true, force: true }).catch(() => undefined)
  }
}
