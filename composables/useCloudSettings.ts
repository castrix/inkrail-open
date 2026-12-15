type CloudChange = { cdn: boolean } | { paused: boolean } | { provider: 'r2' | 'baidu' } | { r2Enabled: boolean } | { syncNow: true }

// Header and Settings share one response. Backup updates never change which
// provider is serving a book and a provider change never starts an upload.
export function useCloudSettings() {
  const { data, refresh, error, status } = useFetch('/api/settings/cloud', { key: 'cloud-settings' })
  const saving = useState<string | null>('cloud-saving', () => null)
  const pages = useState<Record<string, unknown>>('library-pages-v2')
  const message = ref('')

  async function save(body: CloudChange) {
    if (!data.value || saving.value) return false
    saving.value = Object.keys(body)[0]!
    message.value = ''
    try {
      const updated = await $fetch('/api/settings/cloud', { method: 'PATCH', body })
      if ('cdn' in body || 'provider' in body) pages.value = {}
      data.value = updated
      return true
    } catch {
      await refresh().catch(() => {})
      message.value = 'Could not save cloud settings. Check the connection and try again.'
      return false
    } finally {
      saving.value = null
    }
  }

  async function change(field: 'cdn' | 'paused' | 'r2Enabled', event: Event) {
    const input = event.target as HTMLInputElement
    const enabled = input.checked
    const body = field === 'cdn' ? { cdn: enabled } : field === 'paused' ? { paused: !enabled } : { r2Enabled: enabled }
    if (!await save(body)) {
      const saved = data.value
      input.checked = !saved ? !enabled : field === 'cdn' ? saved.cdn : field === 'paused' ? !saved.paused : saved.r2.enabled
    }
  }

  return { data, refresh, error, status, saving, message, save, change }
}
