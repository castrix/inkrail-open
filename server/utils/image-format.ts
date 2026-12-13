// Many gallery page URLs contain only an ID. Keep the downloaded bytes
// unchanged and serve them with their actual image format.
export function imageFormat(binary: Buffer) {
  if (binary[0] === 0xff && binary[1] === 0xd8 && binary[2] === 0xff) return 'jpg'
  if (binary.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (/^GIF8[79]a$/.test(binary.toString('ascii', 0, 6))) return 'gif'
  if (binary.toString('ascii', 0, 4) === 'RIFF' && binary.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  if (/^ftypavi[fs]$/.test(binary.toString('ascii', 4, 12))) return 'avif'
}

export function imageContentType(binary: Buffer, url: string) {
  const format = imageFormat(binary) || url.match(/\.(png|webp|avif|gif|jpe?g)(?:\?|$)/i)?.[1]?.toLowerCase()
  return format && !['jpg', 'jpeg'].includes(format) ? 'image/' + format : 'image/jpeg'
}
