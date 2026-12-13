import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { createError } from 'h3'
import type { Library, LibraryRecovery, Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { discardRestoredSnapshot, readSnapshot, recoveryDirectory, recycleSnapshot, retrieveSnapshot } from './library-recycle-bin'

type Tx = Prisma.TransactionClient
type Deletion = {
  action: 'empty' | 'move' | 'recycle'
  expectedCount: number
  expectedName: string
  expectedPrivate: boolean
  destinationId?: string
  destinationPrivate?: boolean
}
const conflict = () => createError({ statusCode: 409, statusMessage: 'The library changed. Check its contents and try again.' })
const missing = () => createError({ statusCode: 404, statusMessage: 'Library not found.' })
const nameTaken = () => createError({ statusCode: 409, statusMessage: 'A library with that name already exists.' })
const nameKey = (name: string) => name.normalize('NFC').toLowerCase()

export async function saveLibrary(id: string | null, data: { name?: string, isPrivate?: boolean }) {
  try {
    return await prisma.$transaction(async tx => {
      if (data.name !== undefined) {
        const libraries = await tx.library.findMany({ select: { id: true, name: true } })
        if (libraries.some(item => item.id !== id && nameKey(item.name) === nameKey(data.name!))) throw nameTaken()
      }
      if (id === null) return tx.library.create({ data: { name: data.name!, isPrivate: data.isPrivate } })
      return tx.library.update({ where: { id }, data })
    })
  } catch (error: any) {
    if (error.code === 'P2002') throw nameTaken()
    if (error.code === 'P2025') throw missing()
    throw error
  }
}

function availableName(name: string, taken: string[]) {
  const used = new Set(taken.map(nameKey))
  let candidate = name
  for (let i = 1; used.has(nameKey(candidate)); i++) {
    const suffix = i === 1 ? ' (restored)' : ' (restored ' + i + ')'
    candidate = name.slice(0, 60 - suffix.length).trimEnd() + suffix
  }
  return candidate
}

async function checkedLibrary(tx: Tx, id: string, request: Deletion) {
  const library = await tx.library.findUnique({
    where: { id }, include: { _count: { select: { novels: true } } }
  })
  if (!library) throw missing()
  if (library.name !== request.expectedName || library.isPrivate !== request.expectedPrivate ||
    library._count.novels !== request.expectedCount ||
    (request.action === 'empty') !== (library._count.novels === 0)) throw conflict()
  return library
}

async function snapshot(tx: Tx, id: string, request: Deletion) {
  const { _count, ...library } = await checkedLibrary(tx, id, request)
  const novels = await tx.libraryNovel.findMany({
    where: { libraryId: id }, orderBy: { id: 'asc' }, select: { id: true, novelId: true, addedAt: true }
  })
  const preferences = await tx.sourcePreference.findMany({ where: { lastLibraryId: id }, orderBy: { sourceSite: 'asc' } })
  return { library, novels, preferences }
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>
async function remove(tx: Tx, library: Library, destination?: Library) {
  const id = library.id
  if (destination) {
    // Keep original dates and IDs. If both shelves contain a title,
    // the existing destination row wins and the redundant row cascades away.
    await tx.$executeRaw`UPDATE OR IGNORE "LibraryNovel" SET "libraryId" = ${destination.id} WHERE "libraryId" = ${id}`
    await tx.sourcePreference.updateMany({
      where: { lastLibraryId: id }, data: { lastLibraryId: destination.id }
    })
  } else {
    await tx.sourcePreference.deleteMany({ where: { lastLibraryId: id } })
  }
  // Novel data, downloads, reading progress and memberships on other shelves stay intact.
  await tx.library.delete({ where: { id } })
  if (library.isDefault) {
    const replacement = destination && !destination.isPrivate ? destination : await tx.library.findFirst({
      where: { isPrivate: false }, orderBy: { createdAt: 'asc' }
    })
    if (replacement) await tx.library.update({ where: { id: replacement.id }, data: { isDefault: true } })
    else {
      const names = await tx.library.findMany({ select: { name: true } })
      const name = availableName(nameKey(library.name) === 'default' ? 'Inbox' : 'Default', names.map(item => item.name))
      await tx.library.create({ data: { name, isDefault: true } })
    }
  }
}

export async function deleteLibrary(id: string, request: Deletion) {
  // A move and an empty deletion are database-only. Neither stages a file, creates
  // a recovery receipt, nor depends on the availability of the Windows Recycle Bin.
  if (request.action !== 'recycle') {
    return prisma.$transaction(async tx => {
      const library = await checkedLibrary(tx, id, request)
      if (request.action === 'move') {
        const destination = request.destinationId && request.destinationId !== id
          ? await tx.library.findUnique({ where: { id: request.destinationId } }) : null
        if (!destination || destination.isPrivate !== request.destinationPrivate) {
          throw createError({ statusCode: 409, statusMessage: 'Choose another library. The destination changed or is unavailable.' })
        }
        await remove(tx, library, destination)
      } else await remove(tx, library)
      return { recycled: false }
    })
  }
  const before = await prisma.$transaction(tx => snapshot(tx, id, request))
  const token = randomUUID()
  const payload = JSON.stringify(before)
  // Never hold the SQLite write lock while Windows is moving the file.
  const file = await recycleSnapshot(token, before.library.isPrivate ? 'Private library' : before.library.name, payload)
  const receipt = { id: token, deletedAt: new Date(), ...file }
  try {
    await prisma.$transaction(async tx => {
      const current = await snapshot(tx, id, request)
      if (JSON.stringify(current) !== payload) throw conflict()
      await tx.libraryRecovery.create({ data: receipt })
      await remove(tx, current.library)
    })
  } catch (error) {
    // A concurrent edit won. Undo only our staging operation, never the user's edit.
    await retrieveSnapshot(receipt).then(() => discardRestoredSnapshot(receipt)).catch(() => {})
    throw error
  }
  return { recycled: true, recoveryId: token }
}

async function restoreEntries(tx: Tx, { library, novels }: Snapshot) {
  let restored = 0
  // Bound SQLite bind counts. Other memberships remain untouched, including new ones.
  for (let start = 0; start < novels.length; start += 400) {
    const batch = novels.slice(start, start + 400)
    const titles = await tx.novel.findMany({ where: { id: { in: batch.map(n => n.novelId) } }, select: { id: true } })
    const surviving = new Set(titles.map(n => n.id))
    const entries = batch.filter(n => surviving.has(n.novelId)).map(n => ({ ...n, libraryId: library.id }))
    if (entries.length) restored += (await tx.libraryNovel.createMany({ data: entries })).count
  }
  return restored
}

async function recover(receipt: LibraryRecovery) {
  const data = JSON.parse(await retrieveSnapshot(receipt)) as Snapshot
  const { library, preferences, novels } = data
  const result = await prisma.$transaction(async tx => {
    // Consume the receipt in the same transaction as the restore, once only.
    const claimed = await tx.libraryRecovery.deleteMany({ where: { id: receipt.id } })
    if (!claimed.count) throw conflict()
    const shelves = await tx.library.findMany({ select: { id: true, name: true } })
    if (shelves.some(shelf => shelf.id === library.id)) throw conflict()
    const name = availableName(library.name, shelves.map(shelf => shelf.name))
    if (library.isDefault) await tx.library.updateMany({ where: { isDefault: true }, data: { isDefault: false } })
    await tx.library.create({ data: {
      id: library.id, name, isPrivate: library.isPrivate, isDefault: library.isDefault, createdAt: library.createdAt
    } })
    const restored = await restoreEntries(tx, data)
    for (const preference of preferences) {
      const where = { sourceSite: preference.sourceSite }
      // Preserve any new destination chosen since deletion.
      await tx.sourcePreference.upsert({ where, create: preference, update: {} })
    }
    return { id: library.id, name, restored, skipped: novels.length - restored }
  }, { timeout: 15000 })
  await discardRestoredSnapshot(receipt).catch(() => {})
  return result
}

const restoring = new Map<string, ReturnType<typeof recover>>()
export async function restoreLibrary(id: string) {
  const receipt = await prisma.libraryRecovery.findUnique({ where: { id } })
  if (!receipt) throw createError({ statusCode: 404, statusMessage: 'This library is no longer in the Recycle Bin.' })
  const pending = restoring.get(id)
  if (pending) return pending
  const operation = recover(receipt).finally(() => restoring.delete(id))
  restoring.set(id, operation)
  return operation
}

// An owner can also use Restore in Explorer. Only a matching, unconsumed receipt
// from this database can import a file returned to the staging directory.
export async function recoverReturnedLibraries() {
  const files = await readdir(recoveryDirectory()).catch(() => [] as string[])
  const names = files.filter(name => name.endsWith('.inkrail-library'))
  if (!names.length) return
  const returned = await prisma.libraryRecovery.findMany({ where: { fileName: { in: names } } })
  for (const receipt of returned) await restoreLibrary(receipt.id).catch(() => {})
}

export async function recycledLibraries() {
  await recoverReturnedLibraries()
  const receipts = await prisma.libraryRecovery.findMany({ orderBy: { deletedAt: 'desc' } })
  const items = []
  for (const receipt of receipts) {
    const entry = { id: receipt.id, deletedAt: receipt.deletedAt }
    try {
      const data = await readSnapshot(receipt) ?? await readSnapshot(receipt, true)
      if (!data) continue // Emptied in Windows.
      const { library, novels } = JSON.parse(data) as Snapshot
      items.push({ ...entry, name: library.name, isPrivate: library.isPrivate, count: novels.length })
    } catch {
      items.push({ ...entry, unavailable: true })
    }
  }
  return items
}
