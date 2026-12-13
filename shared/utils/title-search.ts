export type MetadataKind = 'author' | 'publisher' | 'category' | 'tag'
type Title = {
  sourceSite?: string; contentRating?: string; author?: string | null; publisher?: string | null
  category?: string | null; tags?: string[] | null; tagsJson?: string | null
}
type Field = { key: string, type: string, options?: string[] }
const keys: Record<MetadataKind, string[]> = {
  author:['author', 'artist'], publisher:['publisher'], category:['category', 'type', 'genre'], tag:['tag', 'tags']
}

function tagsOf(book: Title) {
  let tags: unknown = book.tags
  if (!tags && book.tagsJson) {
    try { tags = JSON.parse(book.tagsJson) } catch { /* Older books have no tags. */ }
  }
  return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === 'string' && !!tag.trim()) : []
}
function names(value?: string | null) {
  return (value || '').split(/[,，、;]/).map(item => item.trim()).filter(Boolean)
}

// Local metadata and most catalogs are indexed under the original language.
// A translated label can be displayed without changing its search term.
export function titleLinks(book: Title, display: Title, source?: string) {
  function links(kind: MetadataKind, original: string[], translated: string[]) {
    const labels = translated.length ? translated : original
    return labels.map((label, i) => {
      const q = (original.length === labels.length ? original[i] : undefined) || label
      const to = source && source !== 'archive'
        ? { path: '/sources/' + encodeURIComponent(source), query: { q, by: kind } }
        : { path: '/search', query: { q } }
      return { kind, label, to }
    })
  }
  const authors = names(book.author)
  const categories = links('category', names(book.category), names(display.category))
  const tags = links('tag', tagsOf(book), tagsOf(display))
  // Several genres don't fit in the narrow metadata column beside the cover.
  // Keep their original kind and query when showing them in the scrollable row.
  const genres = new Set(categories.map(link => link.to.query.q.toLowerCase()))
  return {
    creators: authors.length || display.author ? links('author', authors, names(display.author))
      : links('publisher', names(book.publisher), names(display.publisher)),
    categories, tags,
    chips: categories.length > 1 ? [...categories, ...tags.filter(link => !genres.has(link.to.query.q.toLowerCase()))] : tags
  }
}
export type TitleLink = ReturnType<typeof titleLinks>['tags'][number]

export function metadataSearch(source: string, fields: Field[], by: string, term: string) {
  if (!term || !Object.hasOwn(keys, by)) return null
  for (const key of keys[by as MetadataKind]) {
    const field = fields.find(item => item.key === key)
    if (!field) continue
    const value = field.type === 'text' ? term : field.options?.find(option => option.toLowerCase() === term.toLowerCase())
    if (value && value !== 'all') return { key, value, query: '' }
  }
  // Hitomi's native adapter supports quoted namespaced terms in its keyword field.
  if (source === 'hitomi' && (by === 'author' || by === 'tag') && !term.includes('"')) {
    return { query: (by === 'author' ? 'artist' : 'tag') + ':"' + term + '"' }
  }
  return { query: term }
}
