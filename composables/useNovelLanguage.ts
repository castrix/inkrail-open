import type { Ref } from 'vue'
import { originalLanguage, type MetadataStatus } from '~/shared/utils/metadata-language'

export function useNovelLanguage(book: Ref<any>) {
  const preferences = useState<Record<string, 'source' | 'id'>>('title-language', () => ({}))
  const cache = useState('library-pages-v2', () => ({}))
  const identity = computed(() => ({
    sourceSite: String(book.value?.sourceSite || ''), sourceNovelId: String(book.value?.sourceNovelId || '')
  }))
  const key = computed(() => JSON.stringify(identity.value))
  const source = computed(() => originalLanguage(book.value?.sourceLanguage || book.value?.language))
  const supported = computed(() => !!book.value && book.value.mediaType !== 'MANGA' && source.value !== 'ID')
  const translation = ref<MetadataStatus>({ status: 'ORIGINAL' })
  const sending = ref(false)
  const issue = ref('')
  watch(() => book.value, (next: any) => {
    translation.value = next?.metadataTranslation || { status: 'ORIGINAL' }
    issue.value = ''
  }, { immediate: true })
  const pending = computed(() => sending.value || ['PENDING', 'RUNNING'].includes(translation.value.status))
  const useID = computed(() => supported.value && (preferences.value[key.value] === 'id' ||
    (!preferences.value[key.value] && (pending.value || !!translation.value.result))))
  const translating = computed(() => useID.value && pending.value && !translation.value.result)
  const display = computed(() => {
    const original = book.value
    const translated = useID.value ? translation.value.result : null
    if (!translated) return original
    return { ...original, ...translated, titleOriginal: translated.title }
  })
  const language = computed(() => ({
    source: source.value, indonesian: useID.value, status: sending.value ? 'PENDING' : translation.value.status,
    issue: issue.value, pending: pending.value, hasTranslation: !!translation.value.result
  }))

  async function selectLanguage(target: 'source' | 'id', event: MouseEvent) {
    preferences.value[key.value] = target
    if (target !== 'id' || !supported.value || pending.value || translation.value.status === 'READY' || translation.value.status === 'DISABLED') return
    const current = key.value
    const launch = prepareFlight('workspace', event)
    sending.value = true
    issue.value = ''
    try {
      const result: any = await $fetch('/api/novel-language', { method: 'POST', body: identity.value })
      if (key.value === current) {
        translation.value = result
        if (result.queued) launch()
      }
    } catch (error: any) {
      if (current === key.value) issue.value = error.data?.statusMessage || 'Could not queue translation. Tap ID to retry.'
    } finally { sending.value = false }
  }
  useVisiblePolling(async () => {
    if (!pending.value || sending.value) return
    const current = key.value
    try {
      const result: any = await $fetch('/api/novel-language', { query: identity.value, retry: 0 })
      if (current !== key.value) return
      translation.value = result
      issue.value = ''
      if (result.status === 'READY') cache.value = {}
    } catch { issue.value = 'Reconnecting…' }
  }, 2000)
  return { display, language, supported, selectLanguage, translating, useID }
}
