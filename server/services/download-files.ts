import { randomUUID } from 'node:crypto'
import { lstat, realpath, rename, unlink } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import type { Prisma } from '@prisma/client'
import { createError } from 'h3'
import prisma from '../lib/prisma'
import { dataRoot } from './storage'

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
  let removed: number
  try {
    removed = await prisma.$transaction(tx => change(tx, stage), { maxWait: 5000, timeout: 30000 })
  } catch (error) {
    let failed = false
    for (const pair of moved.reverse()) await rename(pair.temporary, pair.original).catch(() => { failed = true })
    if (failed) throw createError({ statusCode: 500, statusMessage: 'Some downloads could not be restored. Check the server storage.' })
    throw error
  }
  let cleanupFailed = 0
  for (const file of moved) await unlink(file.temporary).catch(() => { cleanupFailed++ })
  return { removed, cleanupFailed }
}
