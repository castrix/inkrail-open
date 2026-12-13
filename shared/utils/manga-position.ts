export type MangaPosition = { sourcePageId: string; position: number; chapterId?: string; chapterName?: string; chapterPage?: number }

export function mangaPositionKey(source: string, book: string) {
  return 'inkrail:manga-position:' + JSON.stringify([source, book])
}
