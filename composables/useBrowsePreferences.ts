import { filterLanguages } from '~/shared/utils/browse'

type Options = { pinned: string[], last: string, languages: string[] }
const key = 'inkrail:browse-options'
function strings(data: unknown) {
  return Array.isArray(data) ? [...new Set(data.filter((s): s is string => typeof s === 'string'))] : []
}
export function useBrowsePreferences() {
  const options = useState<Options>('browse-options', () => ({ pinned: [], last: '', languages: [] }))
  const ready = useState('browse-options-loaded', () => false)
  const sync = () => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) || '{}')
      options.value = { pinned: strings(stored.pinned), languages: filterLanguages(strings(stored.languages)), last: typeof stored.last === 'string' ? stored.last : '' }
    } catch { /* Settings remain available in this tab. */ }
  }
  const storage = (event: StorageEvent) => { if (event.key === key) sync() }
  onMounted(() => {
    if (!ready.value) { sync(); ready.value = true }
    window.addEventListener('storage', storage)
  })
  onBeforeUnmount(() => window.removeEventListener('storage', storage))
  function save(next: Partial<Options>) {
    options.value = { ...options.value, ...next }
    try { localStorage.setItem(key, JSON.stringify(options.value)) } catch { /* Session-only preferences. */ }
  }
  function togglePin(id: string) {
    const pins = options.value.pinned
    save({ pinned: pins.includes(id) ? pins.filter(key => key !== id) : [...pins, id] })
  }
  return { options, ready, save, togglePin }
}
