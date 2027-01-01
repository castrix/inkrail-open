import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { dataRoot } from './storage'
import { archiveBackupPaths } from './archive-backup-policy'
import {
  type BackupCatalog, type BackupFile, type CloudProvider, BackupError, indexFile, localMedia,
  portableMedia, publicUrl, validateCatalog
} from './cloud-catalog'

// Only portable library records cross hosts. Never copy the application DB,
// credentials, extension settings, jobs, browser data or private reading history.
export function openLibrary(readOnly = true) {
  const url = process.env.DATABASE_URL || 'file:../data/database/inkrail.db'
  if (!url.startsWith('file:')) throw new BackupError('local')
  const db = new DatabaseSync(resolve(process.cwd(), 'prisma', url.slice(5)), { readOnly })
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON')
  return db
}

export function localLibrary() {
  const db = openLibrary()
  try {
    const row = db.prepare('SELECT (SELECT count(*) FROM LibraryNovel) titles, (SELECT count(*) FROM Novel) books, (SELECT count(*) FROM Library WHERE NOT isDefault) otherShelves').get()!
    return { titles: Number(row.titles), empty: !row.books && !row.otherShelves }
  } finally { db.close() }
}

// A cheap revision check avoids rebuilding large catalogs on unchanged scans.
export function libraryRevision() {
  const db = openLibrary()
  try {
    return ['Library', 'LibraryNovel', 'Novel', 'MangaPage', 'Chapter', 'Translation'].map(table => {
      const column = table === 'LibraryNovel' ? 'addedAt' : 'updatedAt'
      const r = db.prepare('SELECT count(*) n, max(' + column + ') stamp FROM ' + table).get()!
      return String(r.n) + ':' + String(r.stamp || 0)
    }).join('|') + '|' + createHash('sha256').update(JSON.stringify([...archiveBackupPaths()])).digest('hex')
  } finally { db.close() }
}

const titleFields = 'id,slug,sourceSite,sourceNovelId,sourceUrl,indexUrl,titleOriginal,titleTranslated,author,category,wordCountLabel,sourceStatus,description,coverUrl,coverPath,tagsJson,sourceLanguage,targetLanguage,mediaType,contentRating,sourceUpdatedAt,lastScrapedAt,createdAt,updatedAt'
const linked = ' IN (SELECT novelId FROM LibraryNovel)'
type Row = Record<string, string | number | null>
type Media = BackupCatalog['pages'][number]['imagePath']

export async function catalogFromLibrary(provider: CloudProvider, writer: string, files: BackupFile[]) {
  const root = dataRoot()
  const present = new Set(files.map(f => f.path))
  const stored = (v: string | number | null) => {
    const ref = portableMedia(root, v as string | null)
    return ref && present.has(ref.path) ? ref : null
  }
  // Embed chapter maps, title metadata and saved clip details so streaming
  // installs can open a collection before downloading any media.
  for (const file of files) {
    if (!indexFile(file.path)) continue
    if (file.bytes > 16 * 1024 ** 2) throw new BackupError('invalid')
    const text = await readFile(resolve(root, file.path), 'utf8')
    if (createHash(provider === 'r2' ? 'md5' : 'sha256').update(text).digest('hex') !== file.hash) throw new BackupError('changed')
    file.metadata = text
  }
  const db = openLibrary()
  const query = (sql: string) => db.prepare(sql).all() as Row[]
  let snapshot
  try {
    db.exec('BEGIN')
    const shelves = query('SELECT id,name,isDefault,isPrivate,createdAt,updatedAt FROM Library ORDER BY id')
      .map(row => ({ ...row, isDefault: !!row.isDefault, isPrivate: !!row.isPrivate }))
    const listings = query('SELECT id,novelId,libraryId,addedAt FROM LibraryNovel ORDER BY id')
    const titles = query('SELECT ' + titleFields + ' FROM Novel WHERE id' + linked + ' ORDER BY id').map(row => ({
      ...row, sourceUrl: publicUrl(row.sourceUrl as string), indexUrl: publicUrl(row.indexUrl as string),
      coverUrl: publicUrl(row.coverUrl as string) || null, coverPath: stored(row.coverPath)
    }))
    const pages = query('SELECT id,novelId,sourcePageId,position,sourceUrl,imagePath,downloadedAt FROM MangaPage WHERE novelId' + linked + ' ORDER BY novelId,position,id')
      .map(row => ({ ...row, sourceUrl: publicUrl(row.sourceUrl as string), imagePath: stored(row.imagePath) }))
    const chapters = query('SELECT id,novelId,sourceChapterId,sourceUrl,position,titleOriginal,titleTranslated,kind,sourcePath,sourceHash,sourcePublishedAt,scrapedAt FROM Chapter WHERE novelId' + linked + ' ORDER BY novelId,position,id')
      .map(row => ({ ...row, sourceUrl: publicUrl(row.sourceUrl as string), sourcePath: stored(row.sourcePath)?.path || null }))
    const translations = query("SELECT id,chapterId,targetLanguage,status,outputPath,sourceHash,translationHash,translatedAt,approvedAt FROM Translation WHERE outputPath IS NOT NULL AND status IN ('TRANSLATED','APPROVED','NEEDS_REVIEW') AND chapterId IN (SELECT id FROM Chapter WHERE novelId" + linked + ') ORDER BY id')
      .map(row => ({ ...row, outputPath: stored(row.outputPath)?.path })).filter(t => t.outputPath)
    db.exec('COMMIT')
    snapshot = { format: 'inkrail-library', version: 1, provider, writer, savedAt: Date.now(), shelves, listings, titles, pages, chapters, translations, files }
  } finally { db.close() }
  return validateCatalog(snapshot, provider)
}

function insert(db: DatabaseSync, table: string, list: string) {
  const columns = list.split(',')
  const sql = 'INSERT INTO ' + table + '(' + list + ') VALUES (' + columns.map(() => '?').join(',') + ')'
  const statement = db.prepare(sql)
  return (row: Record<string, SQLInputValue>) => statement.run(...columns.map(name => row[name] ?? null))
}

function addBooks(db: DatabaseSync, c: BackupCatalog) {
  // Only a pristine installation is eligible. Recheck inside the write
  // transaction, since another client may have added a book during discovery.
  if (db.prepare('SELECT 1 FROM Novel LIMIT 1').get() || db.prepare('SELECT 1 FROM Library WHERE NOT isDefault LIMIT 1').get() ||
      db.prepare("SELECT 1 FROM ScrapeJob WHERE status IN ('RUNNING','PENDING','CANCEL_REQUESTED') LIMIT 1").get()) {
    throw new BackupError('conflict')
  }
  const blank = db.prepare('SELECT id FROM Library WHERE isDefault=1 LIMIT 1').get()
  const root = dataRoot()
  const media = (ref: Media) => localMedia(root, ref)
  const timestamp = c.savedAt
  const shelf = insert(db, 'Library', 'id,name,isDefault,isPrivate,createdAt,updatedAt')
  const title = insert(db, 'Novel', titleFields)
  const listing = insert(db, 'LibraryNovel', 'id,libraryId,novelId,addedAt')
  const page = insert(db, 'MangaPage', 'id,novelId,sourcePageId,position,sourceUrl,imagePath,downloadStatus,downloadedAt,createdAt,updatedAt')
  const chapter = insert(db, 'Chapter', 'id,novelId,sourceChapterId,sourceUrl,position,titleOriginal,titleTranslated,kind,sourcePath,sourceHash,sourcePublishedAt,scrapedAt,scrapeStatus,createdAt,updatedAt')
  const translation = insert(db, 'Translation', 'id,chapterId,targetLanguage,status,outputPath,sourceHash,translationHash,translatedAt,approvedAt,createdAt,updatedAt')
  const defaultId = c.shelves.find(s => s.isDefault)?.id
  for (const item of c.shelves) {
    if (blank && item.isDefault) db.prepare('UPDATE Library SET name=?, isPrivate=?,updatedAt=? WHERE id=?').run(item.name, Number(item.isPrivate), timestamp, blank.id!)
    else shelf({ ...item, isDefault: Number(item.isDefault), isPrivate: Number(item.isPrivate) })
  }
  for (const t of c.titles) title({ ...t, coverPath: media(t.coverPath) })
  for (const l of c.listings) listing({ ...l, libraryId: blank && defaultId === l.libraryId ? blank.id! : l.libraryId })
  const reelIds = new Set(c.titles.filter(t => t.mediaType === 'REELS').map(t => t.id))
  for (const p of c.pages) page({
    ...p, imagePath: media(p.imagePath),
    downloadStatus: p.imagePath ? 'COMPLETED' : reelIds.has(p.novelId) ? 'NOT_DOWNLOADED' : 'PENDING',
    createdAt: p.downloadedAt || timestamp, updatedAt: p.downloadedAt || timestamp
  })
  for (const ch of c.chapters) chapter({
    ...ch, sourcePath: ch.sourcePath && resolve(root, ch.sourcePath), scrapeStatus: ch.sourcePath ? 'COMPLETED' : 'PENDING',
    createdAt: ch.scrapedAt || timestamp, updatedAt: ch.scrapedAt || timestamp
  })
  for (const t of c.translations) translation({
    ...t, outputPath: resolve(root, t.outputPath), createdAt: t.translatedAt || timestamp, updatedAt: t.approvedAt || t.translatedAt || timestamp
  })
}

// Attach only the app's own local databases. No SQL, table or database names
// come from cloud data. Index rows and direct-read receipts commit together.
export function installCatalog(c: BackupCatalog, target: string, account: string, revision: string, stamps: Map<string, string>) {
  const root = dataRoot()
  const db = openLibrary(false)
  try {
    const attach = (file: string, alias: string) => db.prepare('ATTACH DATABASE ? AS ' + alias).run(resolve(root, 'settings', file))
    attach('baidu-sync.sqlite', 'baidu')
    if (c.provider === 'r2') attach('inkrail-r2.sqlite', 'r2')
    attach('cloud-setup.sqlite', 'recovery')
    db.exec('BEGIN IMMEDIATE')
    addBooks(db, c)
    const torrent = db.prepare('INSERT OR IGNORE INTO recovery.torrents(hash) VALUES(?)')
    const r2 = c.provider === 'r2' ? db.prepare('INSERT OR REPLACE INTO r2.copies(target,path,stamp,bytes,md5,mime) VALUES(?,?,?,?,?,?)') : null
    const baidu = db.prepare('INSERT OR REPLACE INTO baidu.uploaded(account,path,stamp,digest) VALUES(?,?,?,?)')
    for (const f of c.files) {
      const stamp = stamps.get(f.path) || 'cloud:' + f.bytes + ':' + f.hash
      if (r2) r2.run(target, f.path, stamp, f.bytes, f.hash, f.mime || 'application/octet-stream')
      else baidu.run(account, f.path, stamp, f.hash)
      if (f.path.startsWith('torrents/')) torrent.run(f.path.split('/')[1]!.toLowerCase())
    }
    db.prepare('UPDATE baidu.delivery SET enabled=1,provider=? WHERE id=1').run(c.provider)
    db.exec('UPDATE baidu.schedule SET paused=1 WHERE id=1')
    if (r2) db.prepare('INSERT OR REPLACE INTO r2.sync(target,enabled) VALUES(?,0)').run(target)
    db.prepare("INSERT OR REPLACE INTO recovery.library(id,provider,target,revision,mode) VALUES(1,?,?,?,'stream')").run(c.provider, target, revision)
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  } finally { db.close() }
}
