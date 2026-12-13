import { BinaryReader } from '@bufbuild/protobuf/wire'
import { gunzipSync } from 'node:zlib'

// Mihon extension store wire fields, including the optional signed JAR resource.
// Keep int64 source IDs as decimal strings throughout.
type Shape = { [field: number]: [key: string, type: 'text' | 'number' | Shape, many?: boolean] }
const source: Shape = { 1: ['id','number'], 2: ['name','text'], 3: ['language','text'], 4: ['homeUrl','text'] }
const resources: Shape = { 1: ['apkUrl','text'], 2: ['iconUrl','text'], 501: ['jarUrl','text'] }
const extension: Shape = {
  1: ['name','text'], 2: ['packageName','text'], 3: ['resources',resources], 4: ['extensionLib','text'],
  5: ['versionCode','number'], 6: ['versionName','text'], 7: ['contentWarning','number'], 8: ['sources',source,true]
}
const list: Shape = { 1: ['extensions',extension,true] }
const store: Shape = { 1: ['name','text'], 2: ['badgeLabel','text'], 3: ['signingKey','text'], 101: ['extensionList',list], 102: ['extensionListUrl','text'] }
function decode(bytes: Uint8Array, shape: Shape): Record<string, any> {
  const reader = new BinaryReader(bytes)
  const result: Record<string, any> = {}
  while (reader.pos < reader.len) {
    const [field, wire] = reader.tag()
    const entry = shape[field]
    if (!entry) { reader.skip(wire, field, 10); continue }
    const [key, type, many] = entry
    if (wire !== (type === 'number' ? 0 : 2)) throw new Error('Invalid repository field.')
    const value = type === 'number' ? String(reader.uint64()) : type === 'text' ? reader.string(true) : decode(reader.bytes(), type)
    if (many) {
      const items = result[key] ||= []
      if (items.length >= (key === 'sources' ? 500 : 10000)) throw new Error('Too many repository entries.')
      items.push(value)
    } else result[key] = value
  }
  return result
}
export function readIndex(input: Buffer, listOnly = false) {
  const bytes = input[0] === 31 && input[1] === 139 ? gunzipSync(input, { maxOutputLength: 12 * 1024 * 1024 }) : input
  const start = bytes.subarray(0, 100).toString('utf8').trimStart()
  if (start.startsWith('{') || start.startsWith('[')) {
    return JSON.parse(bytes.toString('utf8').trimStart(), (key, value, context?: { source?: string }) =>
      key === 'id' && typeof value === 'number' && context?.source ? context.source : value)
  }
  try { return decode(bytes, listOnly ? list : store) }
  catch { throw new Error('Use a Tachiyomi extension index or a signed Inkrail index.') }
}
