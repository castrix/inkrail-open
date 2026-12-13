const STORAGE_KEY = 'inkrail:show-adult-content'

export function useAdultVisibility() {
  const visible = useState<boolean>('adult-content-visible', () => false)
  let stopWatcher: (() => void) | undefined
  const sync = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) visible.value = event.newValue === 'true'
  }

  onMounted(() => {
    try { visible.value = localStorage.getItem(STORAGE_KEY) === 'true' }
    catch { /* Private browsing can restrict storage. The preference still works in this tab. */ }
    stopWatcher = watch(visible, (value: boolean) => {
      try { localStorage.setItem(STORAGE_KEY, String(value)) } catch { /* Session only. */ }
    }, { flush: 'sync' })
    window.addEventListener('storage', sync)
  })
  onBeforeUnmount(() => { stopWatcher?.(); window.removeEventListener('storage', sync) })

  return visible
}
