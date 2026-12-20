import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dataRoot } from '../storage'
import type { DictionaryMode, Gender } from '../../../shared/utils/dictionary'

export interface Evidence {
  chapterId: string
  position: number
  sourceHash: string
}

export interface Fact extends Evidence {
  originalName: string
  gender?: Gender
  appearance?: string
  portrait?: {
    language:string, kind:'appearance'|'intro'|'status'|'alias'|'spelling'|'costume'|'features',
    text:string, summary?:string, sourceName?:string, sources:Evidence[], scanHash?:string
  }
  world?: { setting:string, attire:string }
  // New name -> former name. The original spellings remain independent keys.
  previous?: { originalName: string, translatedName: string, kind: 'alias' | 'rename', newBody?: boolean, sources?:Evidence[] }
  quote: string
}

function withStore<T>(fn: (db: DatabaseSync) => T) {
  const dir = resolve(dataRoot(), 'settings')
  mkdirSync(dir, { recursive:true })
  const db = new DatabaseSync(resolve(dir, 'dictionary.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout=5000')
    if (!db.prepare('PRAGMA user_version').get()?.user_version) db.exec(`
      CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY, mode TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS evidence (
        novel TEXT, name TEXT, chapter TEXT, position INTEGER, hash TEXT, field TEXT, value TEXT,
        PRIMARY KEY (novel,name,chapter,field));
      CREATE INDEX IF NOT EXISTS byChapter ON evidence (novel,position);
      PRAGMA user_version=1;`)
    if (Number(db.prepare('PRAGMA user_version').get()?.user_version)<2) db.exec(`
      CREATE TABLE IF NOT EXISTS options (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS localized (
        novel TEXT, entry TEXT, language TEXT, position INTEGER, chapter TEXT, hash TEXT,
        label TEXT, description TEXT, romanization TEXT,
        PRIMARY KEY (novel,entry,language,chapter));
      CREATE INDEX IF NOT EXISTS localeByChapter ON localized (novel,language,position);
      PRAGMA user_version=2;`)
    if (Number(db.prepare('PRAGMA user_version').get()?.user_version)<3) db.exec(`
      CREATE TABLE IF NOT EXISTS chapterTitles (chapter TEXT, language TEXT, title TEXT, PRIMARY KEY(chapter,language));
      PRAGMA user_version=3;`)
    return fn(db)
  } finally { db.close() }
}

export function dictionaryMode(): DictionaryMode {
  return withStore(db => db.prepare('SELECT mode FROM preferences WHERE id=1').get()?.mode === 'legacy' ? 'legacy' : 'consistent')
}

export function setDictionaryMode(mode: DictionaryMode) {
  withStore(db => db.prepare('INSERT OR REPLACE INTO preferences (id,mode) VALUES (1,?)').run(mode))
}

export function preferredTarget():string | undefined {
  return withStore(db=>db.prepare("SELECT value FROM options WHERE key='target'").get()?.value as string | undefined)
}

export function setPreferredTarget(value:string) {
  withStore(db=>db.prepare("INSERT OR REPLACE INTO options(key,value) VALUES ('target',?)").run(value))
}

export function saveChapterTitle(chapterId:string, language:string, title:string) {
  withStore(db=>db.prepare('INSERT OR REPLACE INTO chapterTitles (chapter,language,title) VALUES (?,?,?)').run(chapterId,language,title))
}

export function localizeChapterTitles(language:string, chapters:({id:string,titleTranslated:string|null}|null)[]) {
  withStore(db=>{
    const title=db.prepare('SELECT title FROM chapterTitles WHERE chapter=? AND language=?')
    for (const chapter of chapters) if (chapter?.id) chapter.titleTranslated=title.get(chapter.id,language)?.title as string || null
  })
}

export interface LocalEntry extends Evidence {
  entry:string
  label:string
  description:string
  romanization:string
}
export function saveLabels(novelId:string, language:string, labels:LocalEntry[]) {
  if (!labels.length) return
  withStore(db=>{
    const save=db.prepare('INSERT OR REPLACE INTO localized(novel,entry,language,position,chapter,hash,label,description,romanization) VALUES (?,?,?,?,?,?,?,?,?)')
    db.exec('BEGIN IMMEDIATE')
    try {
      for(const row of labels) save.run(novelId,row.entry,language,row.position,row.chapterId,row.sourceHash,row.label,row.description,row.romanization)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  })
}

export function availableLabels(novelId:string,language:string,through:number) {
  return withStore(db=>db.prepare('SELECT entry,label,description,romanization,chapter AS chapterId,hash AS sourceHash,position FROM localized WHERE novel=? AND language=? AND position<=? ORDER BY position').all(novelId,language,through) as unknown as LocalEntry[])
}

// Append observations per source chapter, never replace an older chapter's identity.
// Only worker observations are stored. A changed source invalidates its observations.
export function saveFacts(novelId: string, facts: Fact[], timeline?:{name:string,language:string,through:number}) {
  if (!facts.length) return
  withStore(db => {
    db.exec('BEGIN IMMEDIATE')
    try {
      // Replace only this worker's dated snapshots for the completed range.
      // Keep aliases, other languages, translation observations and later facts.
      if (timeline) {
        const clear=db.prepare('DELETE FROM evidence WHERE novel=? AND name=? AND position<=? AND field=?')
        for (const kind of ['features','intro','status','costume','appearance'])
          clear.run(novelId,timeline.name,timeline.through,'portrait:'+timeline.language+':'+kind+':')
      }
      const insert = db.prepare('INSERT OR REPLACE INTO evidence (novel,name,chapter,position,hash,field,value) VALUES (?,?,?,?,?,?,?)')
      for (const fact of facts) {
        const { gender, appearance, previous, world, portrait, ...source } = fact
        if (portrait) {
          const field=['portrait',portrait.language,portrait.kind,portrait.sourceName || ''].join(':')
          insert.run(novelId,fact.originalName,fact.chapterId,fact.position,fact.sourceHash,field,JSON.stringify({...source,portrait}))
        }
        for (const [key, value] of Object.entries({ gender, appearance, previous, world })) {
          if (!value || value === 'unknown') continue
          insert.run(novelId, fact.originalName, fact.chapterId, fact.position, fact.sourceHash, key, JSON.stringify({ ...source, [key]:value }))
        }
      }
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  })
}

export function loadFacts(novelId: string, through: number): Fact[] {
  return withStore(db => db.prepare('SELECT value FROM evidence WHERE novel=? AND position<=? ORDER BY position ASC')
    .all(novelId, through).map(row => JSON.parse(String(row.value)) as Fact))
}

export function dictionaryRevision(novelId:string) {
  return withStore(db=>db.prepare("SELECT max(rowid) AS revision,(SELECT mode FROM preferences WHERE id=1) AS mode,(SELECT value FROM options WHERE key='target') AS target,(SELECT max(rowid) FROM localized WHERE novel=?) AS labels FROM evidence WHERE novel=?").get(novelId,novelId))
}
