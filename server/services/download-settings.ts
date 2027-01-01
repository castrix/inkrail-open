import { readFile, mkdir, writeFile, rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dataRoot } from './storage'
import { type DownloadSource } from '../../shared/utils/download-workers'

// Workers share one extension host. Reserve chapter start times here so adding
// workers can parallelize different sources without multiplying one site's rate.
export const chapterIntervalMs = 3500
export const pageIntervalMs = 350
export const maximumDelayMs = 300_000
export function defaultDownloadDelay(mediaType:string) {
  return mediaType==='NOVEL' ? chapterIntervalMs : mediaType==='MANGA' ? pageIntervalMs : 0
}

type Slot = {last?:number; tail:Promise<void>; blocked:boolean}
const chapterSlots = new Map<string, Slot>()

// A single FIFO per source lets queued workers pick up interval changes
// without starting simultaneously or waiting on old reservations.
export async function paceChapterStart(source: DownloadSource, fallback=chapterIntervalMs) {
  const slot:Slot=chapterSlots.get(source) ?? {tail:Promise.resolve(),blocked:false}
  chapterSlots.set(source,slot)
  const previous=slot.tail
  let release!:()=>void
  slot.tail=new Promise<void>(done=>{release=done})
  try {
    await previous
    while (!slot.blocked && chapterSlots.get(source)===slot) {
      const settings=await getDownloadSettings(source)
      if (slot.blocked || chapterSlots.get(source)!==slot) break
      if (!settings.rateLimit) {chapterSlots.delete(source);return}
      const delay=settings.delayMs ?? fallback
      const remaining=slot.last===undefined ? 0 : slot.last+delay-Date.now()
      if (remaining<=0) {slot.last=Date.now();return}
      await new Promise(resolve=>setTimeout(resolve,Math.min(1000,remaining)))
    }
    if (slot.blocked) throw new Error('WAITING_FOR_ACCESS')
  } finally { release() }
}

export function holdChapterStarts(source: DownloadSource) {
  const slot = chapterSlots.get(source)
  if (slot) slot.blocked = true
  chapterSlots.delete(source)
}

function settingsPath(source: DownloadSource) {
  if (!/^[a-z][a-z0-9.-]{0,79}$/.test(source)) throw new Error('Invalid source ID')
  return resolve(dataRoot(), 'settings', `download-${source}.json`)
}
export async function getDownloadSettings(source: DownloadSource):Promise<{source:string; rateLimit:boolean; delayMs?:number}> {
  try {
    const value = JSON.parse(await readFile(settingsPath(source), 'utf8'))
    const valid=Number.isInteger(value.delayMs) && value.delayMs>=0 && value.delayMs<=maximumDelayMs
    return { source, rateLimit: value.rateLimit !== false, ...(valid ? {delayMs:value.delayMs} : {}) }
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error
    return { source, rateLimit: true }
  }
}
export async function setDownloadSettings(source: DownloadSource, rateLimit: boolean, delayMs?:number|null) {
  if (delayMs===undefined) delayMs=(await getDownloadSettings(source)).delayMs
  if (delayMs!=null && (!Number.isInteger(delayMs) || delayMs<0 || delayMs>maximumDelayMs)) throw Error('Invalid download delay')
  const directory = resolve(dataRoot(), 'settings')
  await mkdir(directory, { recursive: true })
  const path = settingsPath(source), temporary = path+'.'+randomUUID()+'.tmp'
  const values={rateLimit,...(delayMs==null ? {} : {delayMs})}
  await writeFile(temporary, JSON.stringify(values))
  await rename(temporary, path)
  if (!rateLimit) chapterSlots.delete(source)
  return { source, ...values }
}
export async function paceDownload(source: string, delayMs=pageIntervalMs) {
  const start=Date.now()
  while (true) {
    const setting=await getDownloadSettings(source)
    const remaining=start+(setting.delayMs ?? delayMs)-Date.now()
    if (!setting.rateLimit || remaining<=0) return
    await new Promise(resolve=>setTimeout(resolve,Math.min(1000,remaining)))
  }
}
export async function waitDownloadCooldown(source: DownloadSource, milliseconds: number) {
  const until = Date.now() + milliseconds
  while (Date.now() < until && (await getDownloadSettings(source)).rateLimit) {
    await new Promise(resolve => setTimeout(resolve, Math.min(1000, until - Date.now())))
  }
}
