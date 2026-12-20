import { readerMedia, type ReaderMediaType } from './reader-media'

export const cloudBinApi = '/api/settings/cloud/r2-recently-deleted'
export const cloudGallerySize = 2000
export const cloudSorts = ['soonest', 'latest', 'title', 'files'] as const
export type CloudSort = typeof cloudSorts[number]
export type CloudAction = 'keep' | 'purge'
export type CloudScope = { id: string; label: string; action: CloudAction; chapter?: boolean; whole?: boolean }

export const cloudTitlePath = (id: string) => '/cloud-bin/title/' + encodeURIComponent(id)
export const cloudFileUrl = (id: string) => cloudBinApi + '/file?id=' + encodeURIComponent(id)
export function cloudReadPath(titleId: string, chapter?: string, id?: string) {
  const query = new URLSearchParams({ titleId })
  if (chapter) query.set('chapter', chapter)
  if (id) query.set('id', id)
  return '/cloud-bin/read?' + query
}

export type CloudFileKind = ReaderMediaType | 'text' | 'file'
export function cloudFileKind(name: string): CloudFileKind {
  return readerMedia(name)?.mediaType ?? (/\.(md|txt)$/i.test(name) ? 'text' : 'file')
}

export const cloudCount = (n: number, unit: string) =>
  n.toLocaleString() + ' ' + unit + (n === 1 ? '' : 's')

export const cloudUnavailable = (n: number) =>
  'No R2 backup found for ' + cloudCount(n, 'file') + ' deleted from this PC.'

export function cloudFormat(media: string, kind?: CloudFileKind) {
  if (media === 'MANGA') return 'Manga'
  if (media === 'NOVEL') return 'Novel'
  return { image: 'Image', audio: 'Audio', video: 'Video', text: 'Text', file: 'Archive' }[kind || 'file']
}

export function cloudReadAction(kind?: CloudFileKind) {
  if (kind === 'video' || kind === 'audio') return { label: 'Play from R2', icon: 'play' } as const
  if (kind === 'file') return { label: 'View file', icon: 'folder' } as const
  return { label: 'Read from R2', icon: 'book' } as const
}
