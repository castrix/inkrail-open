import { indexedManga } from './sources'
import { sourceManifest } from './extensions'
export async function mangaStreamMetadata(source: string, id: string) {
  const manifest = await sourceManifest(source)
  return indexedManga(source, id, manifest.version)
}
export async function mangaStreamPage(source: string, id: string, position: number) {
  const metadata = await mangaStreamMetadata(source, id)
  const page = metadata.pages.find(p => p.position === position)
  if (!page) throw createError({ statusCode: 404, statusMessage: 'Manga page not found' })
  return { metadata, page }
}
