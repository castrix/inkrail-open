// Run with npm run test:libraries. All shelves, titles and Recycle Bin files belong to this test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

test('library management preserves the books and only undoes this library’s changes', async t => {
  const root = mkdtempSync(resolve(tmpdir(), 'inkrail-library-test-'))
  const database = resolve(root, 'test.db')
  writeFileSync(database, '')
  process.env.DATA_DIR = root
  process.env.DATABASE_URL = 'file:' + database.replaceAll('\\', '/')
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], { windowsHide: true })
  const { default: db } = await import('../server/lib/prisma.ts')
  const { saveLibrary, deleteLibrary, restoreLibrary, recycledLibraries, recoverReturnedLibraries } = await import('../server/services/library-lifecycle.ts')
  const { retrieveSnapshot } = await import('../server/services/library-recycle-bin.ts')
  const libraries = () => db.library.findMany({ orderBy: { name: 'asc' } })
  const list = async libraryId => (await db.libraryNovel.findMany({ where: { libraryId } })).map(row => row.novelId).sort()
  const name = '月の本棚'
  const source = await db.library.create({ data: { name, isDefault: true, isPrivate: true } })
  const destination = await saveLibrary(null, { name: 'Night Train' })
  const other = await saveLibrary(null, { name: 'Reading now' })
  const id = source.id
  const request = { expectedName: name, expectedPrivate: true, expectedCount: 3, action: 'move', destinationId: destination.id, destinationPrivate: false }
  const recycle = { expectedCount: 3, expectedName: name, expectedPrivate: true, action: 'recycle' }
  const backupId = async () => (await db.libraryRecovery.findFirstOrThrow()).id
  const chapterFile = resolve(root, 'download.txt')
  const url = 'https://example.org/story'
  writeFileSync(chapterFile, 'Test chapter')
  await db.novel.createMany({ data: ['a', 'b', 'c', 'd'].map(id => ({
    id, slug: id, sourceNovelId: id, sourceUrl: url, indexUrl: url, titleOriginal: id
  })) })
  const chapter = await db.chapter.create({ data: {
    novelId: 'a', sourceChapterId: '1', sourceUrl: url, position: 1, titleOriginal: 'First', sourcePath: chapterFile
  } })
  await db.readingProgress.create({ data: { novelId: 'a', chapterId: chapter.id, position: 0.45 } })
  const bookmark = (libraryId, novelId) => db.libraryNovel.create({ data: { libraryId, novelId } })
  const firstLink = await bookmark(id, 'a')
  await bookmark(id, 'b')
  await bookmark(id, 'c')
  const duplicate = await bookmark(destination.id, 'b')
  await bookmark(destination.id, 'd')
  await bookmark(other.id, 'a')
  const preference = sourceSite => db.sourcePreference.findUnique({ where: { sourceSite } })
  await db.sourcePreference.createMany({ data: ['a', 'b'].map(sourceSite => ({ sourceSite, lastLibraryId: id })) })
  try {
    await t.test('rename is unique, preserves identity and keeps privacy independent', async () => {
      const changed = await saveLibrary(other.id, { name: 'Up next' })
      assert.equal(changed.id, other.id)
      assert.equal(changed.name, 'Up next')
      await assert.rejects(saveLibrary(other.id, { name: 'NIGHT TRAIN' }), { statusCode: 409 })
      await assert.rejects(saveLibrary(null, { name: 'up next' }), { statusCode: 409 })
      assert.equal((await saveLibrary(other.id, { isPrivate: true })).name, 'Up next')
      assert.deepEqual(await list(other.id), ['a'])
    })
    await t.test('empty deletion needs no recovery and stale or invalid requests fail closed', async () => {
      const empty = await saveLibrary(null, { name: 'Empty' })
      const remove = { action: 'empty', expectedName: empty.name, expectedPrivate: false, expectedCount: 0 }
      await deleteLibrary(empty.id, remove)
      assert.equal(await db.library.findUnique({ where: { id: empty.id } }), null)
      for (const invalid of [
        { ...remove, expectedName: name, expectedPrivate: true }, { ...request, expectedPrivate: false }, { ...request, expectedCount: 4 }, { ...request, expectedName: 'Different' },
        { ...request, destinationId: id }, { ...request, destinationId: 'missing' }, { ...request, destinationPrivate: true }
      ]) await assert.rejects(deleteLibrary(id, invalid), { statusCode: 409 })
      assert.deepEqual(await list(id), ['a', 'b', 'c'])
      assert.equal(await db.libraryRecovery.count(), 0)
    })
    await t.test('failure to stage a snapshot never changes library records', async () => {
      process.env.DATA_DIR = chapterFile
      try { await assert.rejects(deleteLibrary(id, recycle), { statusCode: 503 }) }
      finally { process.env.DATA_DIR = root }
      assert.deepEqual(await list(id), ['a', 'b', 'c'])
      assert.equal((await preference('a')).lastLibraryId, id)
    })
    const windowsOnly = { skip: process.platform !== 'win32' }
    await t.test('a complete deletion goes to the host bin and undo respects later choices', windowsOnly, async () => {
      await deleteLibrary(id, recycle)
      const receipt = await db.libraryRecovery.findFirstOrThrow()
      assert.ok(existsSync(receipt.recyclePath))
      assert.ok(!receipt.fileName.includes(name))
      const [item] = await recycledLibraries()
      assert.equal(item.count, 3)
      assert.equal(item.name, name)
      assert.deepEqual(await list(destination.id), ['b', 'd'])
      assert.deepEqual(await list(other.id), ['a'])
      assert.equal(await preference('a'), null)
      await db.sourcePreference.create({ data: { sourceSite: 'b', lastLibraryId: other.id } })
      await bookmark(other.id, 'c')
      const replacement = await saveLibrary(null, { name })
      const [one, two] = await Promise.all([restoreLibrary(receipt.id), restoreLibrary(receipt.id)])
      assert.equal(one.id, two.id)
      assert.equal(one.name, name + ' (restored)')
      assert.equal(one.restored, 3)
      assert.equal((await db.library.findUniqueOrThrow({ where: { id } })).isPrivate, true)
      assert.deepEqual(await list(id), ['a', 'b', 'c'])
      assert.deepEqual(await list(destination.id), ['b', 'd'])
      assert.deepEqual(await list(other.id), ['a', 'c'])
      assert.equal((await db.libraryNovel.findUniqueOrThrow({ where: { id: duplicate.id } })).libraryId, destination.id)
      assert.deepEqual(await db.libraryNovel.findUnique({ where: { id: firstLink.id } }), firstLink)
      assert.equal((await preference('a')).lastLibraryId, id)
      assert.equal((await preference('b')).lastLibraryId, other.id)
      assert.equal((await libraries()).filter(x => x.isDefault).length, 1)
      assert.ok(!existsSync(receipt.recyclePath))
      assert.deepEqual(await recycledLibraries(), [])
      await assert.rejects(restoreLibrary(receipt.id), { statusCode: 404 })
      await deleteLibrary(replacement.id, { action: 'empty', expectedName: name, expectedPrivate: false, expectedCount: 0 })
      await saveLibrary(id, { name })
    })
    await t.test('Explorer restore accepts only the recorded snapshot and skips removed titles', windowsOnly, async () => {
      await deleteLibrary(id, recycle)
      assert.deepEqual(await list(id), [])
      assert.deepEqual(await list(destination.id), ['b', 'd'])
      assert.equal((await db.readingProgress.findFirstOrThrow()).position, 0.45)
      assert.equal(readFileSync(chapterFile, 'utf8'), 'Test chapter')
      assert.equal(await preference('a'), null)
      await db.novel.delete({ where: { id: 'c' } })
      const receipt = await db.libraryRecovery.findFirstOrThrow()
      const file = resolve(root, 'library-recovery', receipt.fileName)
      const original = await retrieveSnapshot(receipt)
      writeFileSync(file, original + ' ')
      await recoverReturnedLibraries()
      assert.equal(await backupId(), receipt.id)
      assert.deepEqual(await list(id), [])
      await assert.rejects(restoreLibrary(receipt.id), { statusCode: 409 })
      writeFileSync(file, original)
      await recoverReturnedLibraries()
      assert.equal(existsSync(file), false)
      assert.equal((await preference('a')).lastLibraryId, id)
      assert.deepEqual(await list(id), ['a', 'b'])
      assert.deepEqual(await recycledLibraries(), [])
    })
    await t.test('moving removes the shelf atomically with no Recycle Bin access or receipt', async () => {
      const count = (await list(id)).length
      process.env.DATA_DIR = chapterFile // Impossible to stage a file here.
      try {
        assert.deepEqual(await deleteLibrary(id, { ...request, expectedCount: count }), { recycled: false })
      } finally { process.env.DATA_DIR = root }
      assert.equal(await db.library.findUnique({ where: { id } }), null)
      assert.equal(await db.libraryRecovery.count(), 0)
      assert.deepEqual(await list(destination.id), count === 2 ? ['a', 'b', 'd'] : ['a', 'b', 'c', 'd'])
      assert.deepEqual(await list(other.id), ['a'])
      assert.equal((await db.libraryNovel.findUniqueOrThrow({ where: { id: duplicate.id } })).libraryId, destination.id)
      assert.equal((await db.libraryNovel.findUniqueOrThrow({ where: { id: firstLink.id } })).libraryId, destination.id)
      assert.equal((await preference('a')).lastLibraryId, destination.id)
      assert.equal((await db.library.findUniqueOrThrow({ where: { id: destination.id } })).isDefault, true)
      assert.equal((await db.readingProgress.findFirstOrThrow()).position, 0.45)
      assert.equal(readFileSync(chapterFile, 'utf8'), 'Test chapter')
      assert.deepEqual(await recycledLibraries(), [])
    })
  } finally {
    for (const receipt of await db.libraryRecovery.findMany()) await restoreLibrary(receipt.id).catch(() => {})
    await db.$disconnect()
    if (root.startsWith(resolve(tmpdir(), 'inkrail-library-test-'))) rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
