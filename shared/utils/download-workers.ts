export type DownloadSource = string

const workerTypes: Record<string, string[]> = {
  scrape: ['SCRAPE_CHAPTERS', 'DOWNLOAD_MANGA'],
  novel: ['SCRAPE_CHAPTERS'],
  manga: ['DOWNLOAD_MANGA'],
  torrent: ['DOWNLOAD_TORRENT'],
  archive: ['DOWNLOAD_ARCHIVE'],
  translation: ['TRANSLATE_CHAPTER', 'REPAIR_TRANSLATION', 'EXTRACT_ENTITIES', 'RECONCILE_DICTIONARY', 'TRANSLATE_METADATA'],
  image: ['GENERATE_CHARACTER_IMAGE', 'DETECT_CHARACTER_SKINS']
}

export function workerJobTypes(type?: string) {
  if (type === undefined) return null
  if (!Object.prototype.hasOwnProperty.call(workerTypes, type)) throw new Error('Unknown worker type')
  return workerTypes[type]
}

export function downloadWorkerScope(source: string) {
  if (!/^[a-z][a-z0-9.-]{0,79}$/.test(source)) throw new Error('Invalid download source')
  return { type: { in: workerTypes.scrape }, novel: { is: { sourceSite: source } } }
}
