export type ReaderMediaType = 'image' | 'video' | 'audio'
// The index, local extractor and cloud readers must accept the same ZIP members.
export const MAX_ARCHIVE_IMAGE_BYTES = 96 * 1024 * 1024
const videoTypes: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg' }
const audioTypes: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac' }
export function readerMedia(name: string): { mediaType: ReaderMediaType, contentType: string } | undefined {
  const extension = name.split(/[?#]/)[0]?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || ''
  if (videoTypes[extension]) return { mediaType: 'video', contentType: videoTypes[extension] }
  if (audioTypes[extension]) return { mediaType: 'audio', contentType: audioTypes[extension] }
  const imageTypes: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif' }
  if (imageTypes[extension]) return { mediaType: 'image', contentType: imageTypes[extension] }
}

type Timestamp = Date | string | number | null

// A thumbnail and the same full page have identical bytes. Use one cache
// key whether the timestamp came from Prisma or a JSON directory response.
export function savedPageUrl(page: { id: string, downloadedAt?: Timestamp, updatedAt?: Timestamp }, media: ReaderMediaType = 'image') {
  const stamp = page.downloadedAt ?? page.updatedAt
  const time = typeof stamp === 'string' ? Date.parse(stamp) : stamp instanceof Date ? stamp.getTime() : stamp
  const version = time != null && Number.isFinite(time) ? time : encodeURIComponent(String(stamp ?? ''))
  return '/api/manga/pages/' + encodeURIComponent(page.id) + (media === 'image' ? '/image?v=' : '/media?v=') + version
}
