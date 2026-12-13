import { DatabaseSync } from 'node:sqlite'
import { afterAll, expect, it, vi } from 'vitest'
import { libraryProgress } from '../server/services/library-progress'

const db = new DatabaseSync(':memory:')
vi.mock('../server/lib/prisma', () => ({
  default: { $queryRaw: (query: { sql: string; values: string[] }) => db.prepare(query.sql).all(...query.values) }
}))

afterAll(() => db.close())

it('counts only the requested pages and chapters, including partial or failed downloads', async () => {
  db.exec(`
    CREATE TABLE MangaPage(novelId TEXT, downloadStatus TEXT);
    CREATE TABLE Chapter(novelId TEXT, scrapeStatus TEXT);
    INSERT INTO MangaPage VALUES ('m','COMPLETED'),('m','FAILED'),('m','PENDING'),('off-shelf','COMPLETED');
    INSERT INTO Chapter VALUES ('n','COMPLETED'),('n','COMPLETED'),('n','FAILED'),('other','COMPLETED');
  `)
  const { pages, chapters } = await libraryProgress(['m', 'n', 'empty', "a'b"])
  expect([...pages]).toEqual([['m', { total: 3, completed: 1 }]])
  expect([...chapters]).toEqual([['n', { total: 3, completed: 2 }]])
  expect(await libraryProgress([])).toEqual({ pages: new Map(), chapters: new Map() })
})
