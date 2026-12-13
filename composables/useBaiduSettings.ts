// The header shortcut and the settings page operate on the same delivery preference.
export function useBaiduSettings() {
  const { data, refresh, error, status } = useFetch('/api/downloads/baidu', { key: 'baidu-settings' })
  const saving = useState<'cdn' | 'paused' | null>('baidu-saving', () => null)
  const pages = useState<Record<string, unknown>>('library-pages-v2')
  const message = ref('')

  async function change(field: 'cdn' | 'paused', event: Event) {
    const input = event.target as HTMLInputElement
    if (!data.value || saving.value) return
    const previous = data.value
    const enabled = input.checked
    saving.value = field
    message.value = ''
    try {
      const body = field === 'cdn' ? { cdn: enabled } : { paused: !enabled }
      const updated = await $fetch('/api/downloads/baidu', { method: 'PATCH', body })
      if (field === 'cdn') pages.value = {}
      data.value = updated
    } catch {
      await refresh().catch(() => {})
      const saved = data.value || previous
      input.checked = field === 'cdn' ? saved.cdn : !saved.paused
      message.value = 'Could not save the ' + (field === 'cdn' ? 'CDN' : 'sync') + ' setting. Try again.'
    } finally {
      saving.value = null
    }
  }

  return { data, refresh, error, status, saving, message, change }
}
