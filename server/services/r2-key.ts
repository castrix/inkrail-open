import { R2Error, r2KeyPath } from './r2-client'
export const R2_PREFIX = 'inkrail/'
export function r2ObjectKey(path: string) {
  if (!/^(library|archives|torrents)\//.test(path) || path.split('/').some(part => part.startsWith('.'))) throw new R2Error('invalid')
  const name = R2_PREFIX + path
  r2KeyPath(name)
  return name
}
