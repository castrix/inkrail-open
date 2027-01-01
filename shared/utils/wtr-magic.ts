/** Accept the email link only. Never forward an arbitrary navigation or return URL. */
export function wtrMagicToken(input:unknown): string | undefined {
  if(typeof input!=='string' || input.length>2048)return
  const raw=input.trim().replaceAll('\\&','&').replaceAll('&amp;','&')
  if(!/^https:\/\/wtr-lab\.com\/auth\/magic-link\?[^#\s\\]+$/i.test(raw))return
  const url=URL.parse(raw)
  if(!url || url.origin!=='https://wtr-lab.com' || url.pathname!=='/auth/magic-link' ||
      url.username || url.password || url.hash)return
  const query=url.searchParams
  if(query.getAll('token').length!==1 || query.getAll('target').length>1 ||
    [...query.keys()].some(key=>key!=='token' && key!=='target'))return
  const target=query.get('target')
  if(target!==null && !/^\/[a-z]{2}(?:-[a-z]{2})?\/novel-list\/?$/i.test(target))return
  const token=query.get('token') || ''
  return /^[A-Za-z0-9_-]{16,512}$/.test(token)?token:undefined
}
