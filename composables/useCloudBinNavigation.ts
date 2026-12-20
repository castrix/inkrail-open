// Remember the current shelves only for this tab. Never accept a return URL
// from a Cloud Bin link or retain queue contents in browser storage.
export function useCloudBinNavigation() {
  return useState('cloud-bin-navigation', () => ({
    library: '/library', catalog: '/cloud-bin', catalogScroll: 0,
    title: '', titleScroll: 0, notice: ''
  }))
}

type Position = { id: string; chapter?: string; page: number }
export function useCloudBinPositions() {
  return useState<Record<string, Position>>('cloud-bin-positions', () => ({}))
}
