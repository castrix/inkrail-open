import { computed, onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue'

type SearchSource = { id: string, name: string, capabilities?: string[], contentRating: string, icon?: string, repoBadge?: string }
type SourceHit = { sourceSite: string, sourceNovelId: string, titleOriginal: string, author?: string, coverUrl?: string, category?: string }
type SourceResponse = { sources: SourceHit[], errors: { source: string, message: string }[], cache?: { state: string }[] }
type Group = SearchSource & { items: SourceHit[], error?: { message: string } }

// Append groups in arrival order so a slow provider cannot hold up the others
// or insert its results above the title the reader is about to tap.
export function useSourceResults(
  catalogs: Ref<SearchSource[] | null | undefined>,
  query: Ref<string>, source: Ref<string>, includeAdult: Ref<boolean>
) {
  const groups = shallowRef<Group[]>([])
  const pending = shallowRef(false)
  const count = computed(() => groups.value.reduce((total, group) => total + group.items.length, 0))
  let controller: AbortController | undefined
  let stop: (() => void) | undefined

  async function run() {
    controller?.abort()
    const { signal } = controller = new AbortController()
    const q = query.value.trim()
    const adult = includeAdult.value
    const queue = (catalogs.value || []).filter(s => (source.value === 'all' || s.id === source.value) &&
      (adult || s.contentRating !== 'ADULT') && s.capabilities?.includes('search'))
    groups.value = []
    pending.value = !!q && queue.length > 0
    if (!pending.value) return
    const fetchGroup = (manifest: SearchSource, fresh = false) => $fetch<SourceResponse>('/api/search', {
      query: { q, scope: 'sources', source: manifest.id, includeAdult: adult ? '1' : '0', revalidate: fresh ? '1' : '0' },
      signal, retry: 0
    })
    async function consume() {
      while (queue.length && !signal.aborted) {
        const manifest = queue.shift()!
        const show = (value: SourceResponse) => {
          if (signal.aborted) return
          const items = value.sources.filter(hit => hit.sourceSite === manifest.id)
          const error = value.errors.find(failure => failure.source === manifest.id)
          if (!items.length && !error) return
          const group = { ...manifest, items, error }
          const index = groups.value.findIndex(s => s.id === manifest.id)
          if (index < 0) groups.value = [...groups.value, group]
          else if (!error) groups.value = groups.value.map((s, i) => i === index ? group : s)
        }
        try {
          const result = await fetchGroup(manifest)
          show(result)
          if (result.cache?.some(c => c.state === 'stale') && !signal.aborted) {
            await fetchGroup(manifest, true).then(show).catch(() => {})
          }
        } catch {
          if (!signal.aborted) show({ sources: [], errors: [{ source: manifest.id, message: 'This source could not be reached.' }] })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, consume))
    if (!signal.aborted) pending.value = false
  }
  onMounted(() => { stop = watch([catalogs, query, source, includeAdult], run, { immediate: true }) })
  onBeforeUnmount(() => { stop?.(); controller?.abort() })
  return { groups, pending, count, retry: run }
}
