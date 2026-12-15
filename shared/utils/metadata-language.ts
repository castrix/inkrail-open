export function originalLanguage(input?: string | null) {
  const label = input?.trim().toLowerCase().replaceAll('_', '-') || ''
  if (['bahasa indonesia', 'indonesian', 'indonesia', 'bahasa', 'ind', 'in'].includes(label) || /^(?:id|ind|in)(?:-|$)/.test(label)) return 'ID'
  if (label === 'english') return 'EN'
  if (label.startsWith('chinese') || label === 'mandarin') return 'ZH'
  if (label === 'japanese') return 'JA'
  if (label === 'korean') return 'KO'
  if (!label || ['und', 'mul', 'all'].includes(label)) return 'Original'
  return /^[a-z]{2,3}(-|$)/.test(label) ? label.split('-')[0]!.toUpperCase() : 'Original'
}

export type IndonesianMetadata = {
  title: string
  author: string
  description: string
  category: string
  wordCountLabel: string
  sourceStatus: string
  tags: string[]
}
export type MetadataStatus = {
  status: 'ORIGINAL' | 'PENDING' | 'RUNNING' | 'READY' | 'STALE' | 'FAILED' | 'DISABLED'
  result?: IndonesianMetadata
}
