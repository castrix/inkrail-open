export type BrowseMode = 'infinite' | 'pages'

export function useBrowseMode() {
  const mode = useState<BrowseMode>('browse-mode-v1', () => 'infinite')
  const restored = useState('browse-mode-restored-v1', () => false)

  onMounted(() => {
    if (!restored.value) {
      try {
        const saved = localStorage.getItem('inkrail:browse-mode')
        if (saved === 'infinite' || saved === 'pages') mode.value = saved
      } catch { /* Browser storage can be disabled. */ }
      restored.value = true
    }
  })

  watch(mode, (value: BrowseMode) => {
    if (!import.meta.client) return
    try { localStorage.setItem('inkrail:browse-mode', value) } catch { /* Browser storage can be disabled. */ }
  })

  return { mode }
}
