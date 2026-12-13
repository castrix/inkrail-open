const local = { repoBadge: 'Inkrail', repository: 'Inkrail sources', publisher: 'bb'.repeat(32), version: '1.3.1', enabled: true, contentRating: 'SAFE', mediaType: 'MANGA', language: 'en' }
const kei = { ...local, bridge: true, repoBadge: 'KEI', repository: 'Keiyoushi', version: '1.6.4' }
const pkg = { ...kei, name: 'MangaDex', id: 'eu.tachiyomi.extension.all.mangadex', packageName: 'eu.tachiyomi.extension.all.mangadex',
  update: '1.6.5', language: 'all', contentRating: 'MIXED', sources: [{ name: 'MangaDex', language: 'en', id: '10001' }, { name: 'MangaDex', language: 'id', id: '10002' }], selected: ['10001'] }
const sources = [
  { ...local, id: 'mangadex', name: 'MangaDex', icon: 'MD', configurable: true },
  { ...local, id: 'novelping', name: 'NovelPing', mediaType: 'NOVEL', language: 'en' },
  { ...local, id: 'twkan', name: 'TWKAN', configurable: true, mediaType: 'NOVEL', language: 'zh' },
  { ...local, id: 'archive', name: 'Archive', builtIn: true, language: 'all', repository: 'Built-in', repoBadge: 'Built-in' },
  { ...kei, id: 'tachi-kei.10001', name: 'MangaDex', extensionId: pkg.id, contentWarning: 'MIXED', contentRating: 'ADULT', icon: 'MD' },
  { ...local, id: 'manga-plus', name: 'MANGA Plus', icon: 'M+', language: 'id', repoBadge: 'Local', repository: 'Local' },
  { ...local, id: 'unlisted', name: 'Hidden entry', contentRating: 'ADULT' }
].map(s => ({ ...s, extensionId: s.extensionId || s.id, filters: [], capabilities: ['search','browse'] }))
const summary = { sources, installed: [...sources.filter(s => !s.builtIn && !s.bridge),pkg], owner: true, runtime: true,
  catalogUpdated: 42, repositories: [{ name: local.repository, fingerprint: local.publisher }], available: [] }
const entries = ['Comic Days', 'Manga Park', 'Manga Time', 'Manga Up!', 'Shonen Jump', 'Webtoon'].map((name,i) => ({
  ...kei, id: 'pkg' + i, name, language: i === 0 ? 'ja' : 'en', packageName: 'pkg' + i,
  sources: [{ id: String(i + 40), language: i === 0 ? 'ja' : 'en', name }]
}))
const catalog = { entries, total: entries.length, more: false, page: 1, updated: 42,
  languages: ['all','ar','bg','bn','ca','cs','de','en','fr','id','ja','zh','ko','pt-BR','sv','th','vi'] }
const libraries = [{ id: 'fiction', name: 'Fiction' }]
const books = [{ id: 'b', slug: 'sample', sourceSite: 'mangadex', mediaType: 'MANGA', titleOriginal: 'The Midnight Train', libraries }]
export { summary, catalog, libraries, books }
