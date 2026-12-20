import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { dataRoot, writeAtomic } from '../storage'
import { codexWorker } from '../codex-app-server'
import { translationConfig } from '../translation'
import { AgentFailure, providerFailure } from './errors'
import { apiImage } from './remote'
import { routeAgent } from './router'
import { faceDirection, motionDirection, type PosePlan } from '../dictionary/pose'

async function png(bytes: Buffer) {
  const input = sharp(bytes, { limitInputPixels: 32_000_000 })
  try {
    const info = await input.metadata()
    if (!['jpeg', 'webp', 'png'].includes(info.format || '')) throw new AgentFailure('format')
    return await input.png().toBuffer()
  } catch { throw new AgentFailure('format') }
}

export const portraitPrompt=[
  'Use the attached full-body illustration as the only visual reference for a matched high resolution avatar. Reframe it as one square, head-and-shoulders close-up of this exact illustration. The face and upper chest should be large and readable at icon size.',
  'Preserve the same person, age, expression, head angle, hair, eyes, lighting, background atmosphere and paint technique. Enlarge the details cleanly without redesigning anything.',
  'Trace how the garment is actually constructed in the reference. Reproduce its exact neckline, seam direction, collar height, underlayers, front fastening, shoulder silhouette, clasps, chain, color blocks, visible equipment and trim. Do not add or substitute fabric layers, crossing lapels, jewelry or cultural motifs absent from the reference.',
  'Keep the reference outfit fully covering the body. One illustrated subject only, no text, no border and no photorealism.'
].join(' ')

type Frame='character.png'|'character-full.png'|'identity-angles.png'

// The CLI shares a generated_images parent across app-server sessions.
// A concurrent portrait must never win a "most recent file" race.
export async function bindThreadImage(cwd:string,file:Frame,threadId?:string) {
  if (!threadId || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(threadId)) return
  const home=process.env.CODEX_HOME || resolve(homedir(),'.codex')
  const folder=resolve(home,'generated_images',threadId)
  const entries=await readdir(folder,{withFileTypes:true}).catch((err:NodeJS.ErrnoException)=>{
    if (err.code==='ENOENT') return []
    throw err
  })
  const paths=entries.filter(e=>e.isFile() && /\.png$/i.test(e.name)).map(e=>resolve(folder,e.name))
  // Some clients write only to the job workspace.
  if (!paths.length) return
  const output=resolve(cwd,file)
  const existing=await readFile(output).catch(()=>undefined)
  const versions=await Promise.all(paths.map(async path=>({path,when:(await stat(path)).mtimeMs})))
  versions.sort((a,b)=>b.when-a.when)
  let selected:Buffer|undefined
  for (const {path} of versions) {
    const frame=await readFile(path)
    if (existing?.equals(frame)) return
    selected ??= frame
  }
  if (selected) await writeAtomic(output,selected)
}

async function renderView(cwd:string,file:Frame,description:string,referenceImage:string|null|undefined,signal:AbortSignal) {
  const result=await routeAgent<Buffer|null>('image',signal,async(route,key,fallback)=>{
    if (route.id==='codex') {
      // codex-default names the image tool. Its parent turn runs on the
      // connected worker model rather than the desktop model.
      const config=translationConfig()
      const model=route.model || config.model
      try {
        const turn=await codexWorker.run({cwd,model,effort:config.reasoningEffort,referenceImage,
          prompt:'$imagegen Create exactly one image. Save it as '+file+' in the current working directory. Use only the exact output returned by this image generation. Never search other threads or select the newest file across the shared images folder. If the output path is unavailable stop after the render, the worker can retrieve your own result.\n\n'+description,
          sandbox:'workspace-write',signal,allowFallback:fallback,checkAccount:true})
        signal.throwIfAborted()
        await bindThreadImage(cwd,file,turn?.threadId)
      } catch (error) {
        signal.throwIfAborted()
        if ((await readdir(cwd)).includes(file)) throw new Error('Image generation interrupted after rendering')
        throw providerFailure(error)
      }
      if (!(await readdir(cwd)).includes(file)) throw new AgentFailure('format')
      return {model:model || route.imageModel,output:null}
    }
    // API providers only receive the pixels used as a reference for this turn.
    const reference=referenceImage
      ? await sharp(referenceImage).resize({width:1536,height:2048,fit:'inside',withoutEnlargement:true}).png().toBuffer()
      : undefined
    const output=await png(await apiImage(route.id,route.imageModel,key,description,reference,signal))
    return {model:route.imageModel,output}
  })
  signal.throwIfAborted()
  if (result.output) await writeAtomic(resolve(cwd,file),result.output)
}

// A single cached view study decouples likeness from the first illustration's
// camera and gaze. Pick one cell, never the whole grid or its layout.
export function identityCell(pose:Pick<PosePlan,'kind'|'noseTowards'|'pitch'>) {
  const inverted=pose.kind==='inverted'
  const col=pose.noseTowards==='front'||pose.noseTowards==='hidden'?1:(pose.noseTowards==='right')!==inverted?2:0
  const row=pose.pitch==='up'?0:pose.pitch==='down'?2:1
  return {col,row,inverted}
}

const studyVersion='angles-grid-v3'
export function identityStudyPath(bytes:Buffer) {
  const digest=createHash('sha256').update(studyVersion).update(bytes).digest('hex')
  return resolve(dataRoot(),'character-face-studies',digest+'.png')
}

export async function identityAngle(cwd:string,face:string,pose:PosePlan,signal:AbortSignal) {
  if (pose.noseTowards==='hidden') return undefined
  const path=identityStudyPath(await readFile(face))
  const dir=resolve(cwd,'identity',studyVersion)
  await mkdir(dir,{recursive:true})
  let sheet=await readFile(path).catch(()=>undefined)
  if (!sheet) {
    const instruction=[
      'Draw a SQUARE 3 by 3 artist rotation sheet for one illustrated character. EXACTLY nine equally sized head studies arranged in THREE rows and THREE columns. Center each head in its own equal cell, on plain gray with even margins. Keep the whole skull, chin and neck inside each cell. No text, dividers, labels or decoration.',
      'Treat the first face as identity only. First remove any sideways tilt. Head roll is ZERO throughout. A level camera, neck upright on a straight vertical axis, no tilted ears or diagonal horizon. Rotate the skull naturally on the neck, independent of where the pupils look. Do not copy the original angle.',
      'Prepare the underlying, freshly washed face for every panel. Omit ALL temporary surface marks such as splashes of blood, mud, dirt, soot, tear tracks, fresh scratches, cuts or bruises. Leave both cheeks, chin and forehead clean in ALL NINE views. These are not part of the likeness. Keep natural complexion, permanent features and bone structure. No scene-specific expression, wetness or lighting.',
      'TOP ROW with chins lifted about 23 degrees, visibly showing the underside of the chin: looking up and screen left, straight up facing front, up and screen right.',
      'MIDDLE ROW at eye level with chins level: turn to screen left, exact straight-on symmetrical front, turn to screen right.',
      'BOTTOM ROW with chins lowered about 23 degrees and crowns visible: looking down and screen left, down facing front, down and screen right.',
      'In the outer columns turn about 40 degrees, so both eyes can still be recognized. LEFT COLUMN noses point left, RIGHT COLUMN noses point right. All views are the same person with the exact facial geometry, age, skin, eyes, hair, distinctive details and painterly style of the reference. Neutral expression, soft even light, no scene, accessories or costume, modest plain high collars.'
    ].join(' ')
    const file='identity-angles.png'
    if (!(await readdir(dir)).includes(file)) await renderView(dir,file,instruction,face,signal)
    sheet=await png(await readFile(resolve(dir,file)))
    const {width,height}=await sharp(sheet).metadata()
    if (!width || !height || Math.abs(width/height-1)>.12 || Math.min(width,height)<720) throw new Error('Invalid identity study format')
    await writeAtomic(path,sheet)
  }
  const {width,height}=await sharp(sheet).metadata()
  const w=Math.floor(width/3),h=Math.floor(height/3)
  const {col,row,inverted}=identityCell(pose)
  const selected=resolve(dir,'likeness.png')
  const crop=sharp(sheet).extract({left:col*w,top:row*h,width:w,height:h})
  if (inverted) crop.rotate(180)
  await crop.png().toFile(selected)
  return selected
}

export function routePortrait(cwd:string, fullBodyPath:string, signal:AbortSignal, pose?:PosePlan) {
  const prompt=pose?.kind==='inverted'
    ? portraitPrompt+' The subject is inverted. Reframe the head and shoulders together, rotating the whole camera frame for an upright icon. Do not straighten or twist the neck relative to the shoulders. Keep the same hair, lighting and physical continuity.'
    : portraitPrompt
  return renderView(cwd,'character.png',prompt,fullBodyPath,signal)
}

// The avatar crop conveys facial identity only. Never use its magnification
// or framing to set scale on the full-figure canvas.
export const figureDirection=[
  'Compose the complete figure FIRST, head to boots with both feet in frame, before drawing facial details. Use a vertical 2:3 canvas with breathing room above and below.',
  'Use natural skeletal proportions for this age, stature, build and species. For a normally proportioned standing older adolescent or adult human, aim for about 7 to 7.5 anatomical head lengths from crown to soles. Measure the head from skull crown to chin, excluding hair, hat and hood. Respect children, documented body differences, transformations and nonhuman anatomy instead of imposing that guide.',
  'Keep natural shoulder width, a full rib cage and pelvis, normal thighs and shins, knees and ankles correctly spaced under the clothing. No oversized head, compressed torso, stubby legs, elongated fashion proportions or forced perspective.',
  'Trace each limb from its joint to its extremity. For ordinary human anatomy show exactly two arms and two legs. Keep hands distinct, attached to their own wrists.',
  'Use a level camera near waist height at a comfortable distance with minimal perspective distortion. Favor a calm upright stance with both feet at similar depth. If the scene requires movement or sitting, preserve the underlying skeleton and show the limbs clearly. No high-angle view, forward lunge or foreshortened legs.',
  'A facial reference is for recognition ONLY. Ignore its crop, scale, pose and clothing. Fit those facial features to the correctly sized head. Never enlarge the head to show more detail.'
].join(' ')

export function fullBodyPrompt(prompt:string,pose?:PosePlan) {
  if (prompt.startsWith('Edit the supplied full-body illustration')) return prompt
  const context=prompt.split(/\n\n/).filter(p=>!p.startsWith('$imagegen') && !p.startsWith('Close-up:') && !p.startsWith('Full body:'))
  const composition=pose && pose.kind!=='standing' ? motionDirection(pose) : figureDirection+(pose?' '+faceDirection(pose):'')
  return ['Generate exactly one polished portrait-oriented full-body illustration.',composition,
    ...context,'Preserve anatomical scale over facial detail. Use refined linework, a distinctive silhouette, cinematic lighting and an atmospheric story-appropriate setting.'].join('\n\n')
}

// Each view is an independent router step. A provider that exhausts its
// quota after the full illustration hands that exact view to its successor.
export async function routeImages(cwd:string, prompt:string, referenceImage:string|null|undefined, signal:AbortSignal,pose?:PosePlan) {
  const fullPath=resolve(cwd,'character-full.png')
  if (!(await readdir(cwd)).includes('character-full.png')) {
    await renderView(cwd,'character-full.png',fullBodyPrompt(prompt,pose),referenceImage,signal)
  }
  signal.throwIfAborted()
  await routePortrait(cwd,fullPath,signal,pose)
}
