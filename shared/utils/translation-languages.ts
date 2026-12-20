import { originalLanguage } from './metadata-language'

const labels = new Intl.DisplayNames(['en'], {type:'language',fallback:'none'})
const codes = ('id en ms zh-Hans zh-Hant ja ko vi th fil ar hi es fr de pt ru it tr nl pl uk sv bn ta te ur fa he '+
  'af am as az be bg bs ca ceb cs cy da el eo et eu fi ga gl gu ha hr hu hy is jv ka kk km kn ku ky la lo lt lv '+
  'mg mi mk ml mn mr my ne no pa ps ro si sk sl so sq sr su sw tl uz yi yo yue zu').split(' ')
export const targetLanguages = codes.map(code=>({code,label:labels.of(code) || code}))
export function languageCode(value:string) {
  const text=value.trim().toLowerCase().replaceAll('_','-')
  const match=targetLanguages.find(l=>l.code.toLowerCase()===text || l.label.toLowerCase()===text)
  if (match) return match.code
  if (['繁體中文','traditional chinese','chinese (traditional)','zh-tw','zh-hk'].includes(text)) return 'zh-Hant'
  if (['简体中文','simplified chinese','chinese (simplified)','zh-cn'].includes(text)) return 'zh-Hans'
  if (text==='日本語') return 'ja'
  if (text==='中文') return 'zh'
  if (text==='한국어') return 'ko'
  return originalLanguage(value).toLowerCase()
}
export function languageLabel(value:string) {
  const code=languageCode(value)
  if (code==='original' || code==='und') return value || 'Original'
  try { return labels.of(code) || value } catch { return value }
}
export const chineseSource=(value:string)=>/^zh(?:-|$)|^yue$/.test(languageCode(value))
export const usesHan=(value:string)=>chineseSource(value) || languageCode(value)==='ja'
