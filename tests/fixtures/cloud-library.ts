import { createHash, randomUUID } from 'node:crypto'
import { type BackupCatalog, type CloudProvider, validateCatalog, sha } from '../../server/services/cloud-catalog'

// A self-contained, fictional library for full recovery and reader tests.
export function sampleLibrary(provider: CloudProvider, cover?: Buffer) {
  const now = Date.now()
  const story = '# The Midnight Train\n\nAt midnight the last train pulled into the empty station. A pale gold lantern swung from its door.\n\nMira folded the map and stepped aboard. Where the tracks should have been, a river of stars flowed between the hills.\n\n“Keep your ticket,” said the conductor. “It knows the way home.”'
  const files = new Map<string, Buffer>()
  const chapter = 'library/lantern/chapters/one/source.md'
  const translation = 'library/lantern/chapters/one/id.md'
  const thumbnail = 'library/lantern/cover.png'
  files.set(chapter, Buffer.from(story))
  files.set(translation, Buffer.from('# Kereta Tengah Malam\n\nTepat tengah malam, kereta terakhir tiba di stasiun yang sepi.'))
  if (cover) files.set(thumbnail, cover)
  const base = { createdAt: now, updatedAt: now }
  const catalog: BackupCatalog = {
    format: 'inkrail-library', version: 1, provider, writer: randomUUID(), savedAt: now,
    shelves: [{ id: 'shelf', name: 'Default', isDefault: true, isPrivate: false, ...base },
      { id: 'private', name: 'Favorites', isDefault: false, isPrivate: true, ...base }],
    titles: [{
      id: 'book', slug: 'the-lantern-railway', sourceSite: 'local', sourceNovelId: 'lantern', sourceUrl: '', indexUrl: '',
      titleOriginal: 'The Lantern Railway', titleTranslated: null, author: 'M. Reed', category: 'Fantasy',
      wordCountLabel: null, sourceStatus: 'Completed', description: 'A midnight train, a map of the stars and a ticket home.',
      coverUrl: null, coverPath: cover ? { path: thumbnail } : null, tagsJson: '["Adventure","Fantasy"]', sourceLanguage: 'en',
      targetLanguage: 'id', mediaType: 'NOVEL', contentRating: 'SAFE', sourceUpdatedAt: null, lastScrapedAt: now, ...base
    }],
    listings: [{ id: 'listing', novelId: 'book', libraryId: 'shelf', addedAt: now }], pages: [],
    chapters: [{
      id: 'first', novelId: 'book', sourceChapterId: 'one', position: 1, titleOriginal: 'The Midnight Train', titleTranslated: 'Kereta Tengah Malam',
      sourceUrl: '', sourceHash: sha(story), sourcePath: chapter, sourcePublishedAt: null, scrapedAt: now, kind: 'CHAPTER'
    }],
    translations: [{
      id: 'translation', chapterId: 'first', targetLanguage: 'id', status: 'APPROVED', outputPath: translation,
      sourceHash: sha(story), translationHash: sha(files.get(translation)!), translatedAt: now, approvedAt: now
    }],
    files: [...files].map(([path, body]) => ({ path, hash: createHash(provider === 'r2' ? 'md5' : 'sha256').update(body).digest('hex'), bytes: body.length }))
  }
  return { catalog: validateCatalog(catalog, provider), files }
}
