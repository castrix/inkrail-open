import { R2Error, r2KeyPath } from './r2-client'
export const R2_PREFIX = 'inkrail/'
export const R2_READ_SAMPLE = { key: R2_PREFIX + 'checks/read-16MiB-v1.bin', bytes: 16 * 1024 ** 2 } as const
export function r2ObjectKey(path: string) {
  if (!/^(library|archives|torrents)\//.test(path) || path.split('/').some(part => part.startsWith('.'))) throw new R2Error('invalid')
  const name = R2_PREFIX + path
  r2KeyPath(name)
  return name
}
