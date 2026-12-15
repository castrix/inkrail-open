export function deliverySuffix(provider: 'baidu' | 'r2' = 'baidu', zip = false) {
  if (provider === 'r2') return '&delivery=r2' + (zip ? '&cloudZip=1' : '')
  return zip ? '&cloudZip=1' : '&delivery=baidu'
}

export function r2Delivery(src?: string | null) {
  return !!src && /^\/api\/manga\/pages\/[^/?#]+\/(?:image|media)\?/.test(src) && /[?&]delivery=r2(?:&|$)/.test(src)
}
