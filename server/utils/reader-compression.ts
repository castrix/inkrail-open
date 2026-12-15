export function readerResponseType(path: string) {
  if (/^\/api\/(?:manga\/(?:reader\/[^/]+|[^/]+)|chapters\/[^/]+)\/?$/.test(path)) return 'json'
  if (/^\/(?:manga\/[^/]+(?:\/read)?|sources\/[^/]+\/books\/[^/]+\/read|novels\/[^/]+\/chapters\/[^/]+)\/?$/.test(path)) return 'html'
  return null
}

export function acceptsGzip(header?: string) {
  return !!header?.split(',').some(value => {
    const [coding, quality] = value.trim().toLowerCase().split(/\s*;\s*/)
    if (coding !== 'gzip') return false
    if (quality === undefined) return true
    const q = Number(quality.match(/^q\s*=\s*([\d.]+)$/)?.[1])
    return q > 0 && q <= 1
  })
}
