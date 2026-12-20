import { randomUUID } from 'node:crypto'
import { lstat, realpath, rename, unlink } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Prisma } from '@prisma/client'
import { createError } from 'h3'
import prisma from '../lib/prisma'
import { dataRoot } from './storage'
import { currentMount } from './cloud-setup-state'
import { r2Client, r2Configured } from './r2-client'
import { r2ObjectKey } from './r2-key'
import { enqueueR2Deletes } from './r2-delete-queue'

export const unsafe = () => createError({ statusCode: 409, statusMessage: 'These files are outside the managed download folder. No files were removed.' })
export function inside(root: string, path: string) {
  const child = relative(root, path)
  return Boolean(child && !child.startsWith('..') && !isAbsolute(child))
}

type Stage = (paths: Set<string>) => Promise<void>

// The title-specific service checks file ownership. Recheck the physical path
// and keep every file recoverable until the corresponding database commit.
export async function removeManagedDownloads(change: (tx: Prisma.TransactionClient, stage: Stage) => Promise<number>) {
  const moved: { original: string, temporary: string }[] = []
  const stage = async (paths: Set<string>) => {
    if (!paths.size) return
    const root = await realpath(dataRoot())
    const token = randomUUID()
    for (const path of paths) {
      const file = await lstat(path).catch(error => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      if (!file) continue
      const canonical = await realpath(path)
      if (!file.isFile() || !inside(root, canonical) || relative(resolve(root, relative(dataRoot(), path)), canonical)) throw unsafe()
      const temporary = path + '.removing-' + token
      await rename(path, temporary)
      moved.push({ original: path, temporary })
    }
  }
  // A cloud-streamed library is not a local backup owner.
  const configured = r2Configured() && !currentMount()
  const target = configured ? await r2Client().then(client => client.identity).catch(() => { throw createError({ statusCode: 503, statusMessage: 'Could not verify the R2 backup destination. Nothing was deleted. Try again when R2 is available.' }) }) : null
  let removed: number
  let cloudQueued = 0
  try {
    removed = await prisma.$transaction(async tx => {
      const count = await change(tx, stage)
      if (target && count) {
        const keys = moved.flatMap(({ original }) => {
          const path = relative(dataRoot(), original).split(sep).join('/')
          try { r2ObjectKey(path); return [path] } catch { return [] }
        })
        await enqueueR2Deletes(tx, target, keys)
        cloudQueued = keys.length
      }
      return count
    }, { maxWait: 5000, timeout: 30000 })
  } catch (error) {
    let failed = false
    for (const pair of moved.reverse()) await rename(pair.temporary, pair.original).catch(() => { failed = true })
    if (failed) throw createError({ statusCode: 500, statusMessage: 'Some downloads could not be restored. Check the server storage.' })
    throw error
  }
  let cleanupFailed = 0
  for (const file of moved) await unlink(file.temporary).catch(() => { cleanupFailed++ })
  return { removed, cleanupFailed, ...(cloudQueued ? { cloudQueued } : {}) }
}
