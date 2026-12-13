import { readFile, mkdir, writeFile, rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dataRoot } from './storage'
import { type DownloadSource } from '../../shared/utils/download-workers'

// Workers share one extension host. Reserve chapter start times here so adding
// workers can parallelize different sources without multiplying one site's rate.
export const chapterIntervalMs = 3500
const chapterSlots = new Map<string, { next: number, blocked: boolean }>()

export async function paceChapterStart(source: DownloadSource) {
  if (!(await getDownloadSettings(source)).rateLimit) {
    chapterSlots.delete(source)
    return
  }
  // Reserve synchronously, before waiting. Two workers arriving together
  // must never receive the same start time.
  const slot = chapterSlots.get(source) ?? { next: 0, blocked: false }
  const now = Date.now()
  const start = Math.max(now, slot.next)
  slot.next = start + chapterIntervalMs
  chapterSlots.set(source, slot)
  while (!slot.blocked && chapterSlots.get(source) === slot && Date.now() < start) {
    await new Promise(resolve => setTimeout(resolve, Math.min(1000, start - Date.now())))
    if (!(await getDownloadSettings(source)).rateLimit) break
  }
  if (slot.blocked) throw new Error('WAITING_FOR_ACCESS')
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
export async function getDownloadSettings(source: DownloadSource) {
  try {
    const value = JSON.parse(await readFile(settingsPath(source), 'utf8'))
    return { source, rateLimit: value.rateLimit !== false }
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error
    return { source, rateLimit: true }
  }
}
export async function setDownloadSettings(source: DownloadSource, rateLimit: boolean) {
  const directory = resolve(dataRoot(), 'settings')
  await mkdir(directory, { recursive: true })
  const path = settingsPath(source), temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify({ rateLimit }))
  await rename(temporary, path)
  if (!rateLimit) chapterSlots.delete(source)
  return { source, rateLimit }
}
export async function paceDownload(source: string, delayMs: number) {
  if ((await getDownloadSettings(source as DownloadSource)).rateLimit) {
    await new Promise(resolve => setTimeout(resolve, delayMs))
  }
}
export async function waitDownloadCooldown(source: DownloadSource, milliseconds: number) {
  const until = Date.now() + milliseconds
  while (Date.now() < until && (await getDownloadSettings(source)).rateLimit) {
    await new Promise(resolve => setTimeout(resolve, Math.min(1000, until - Date.now())))
  }
}
