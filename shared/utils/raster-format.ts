// File extensions and CDN headers can both be stale for saved manga.
// Read only the first 12 bytes, with the same checks on the server and phone.
export function rasterFormat(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  const header = String.fromCharCode(...bytes.subarray(0, 12))
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'png'
  if (/^GIF8[79]a/.test(header)) return 'gif'
  if (header.startsWith('RIFF') && header.slice(8) === 'WEBP') return 'webp'
  if (/^ftypavi[fs]$/.test(header.slice(4))) return 'avif'
}

export function rasterContentType(bytes: Uint8Array, fallback: string) {
  const format = rasterFormat(bytes)
  return format === 'jpg' ? 'image/jpeg' : format ? 'image/' + format : fallback
}
