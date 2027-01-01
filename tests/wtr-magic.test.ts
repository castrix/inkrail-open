import {describe,expect,it} from 'vitest'
import {wtrMagicToken} from '../shared/utils/wtr-magic'

const token='fixture_0123456789abcdef'
const prefix='https://wtr-lab.com/auth/magic-link?token='+token
const target='target=%2Fen%2Fnovel-list'
describe('WTR-LAB email links',()=>{
  it('accepts the direct WTR-LAB email URL and escaped separators',()=>{
    for(const sep of ['&','\\&','&amp;'])expect(wtrMagicToken('  '+prefix+sep+target+'  ')).toBe(token)
    expect(wtrMagicToken(prefix)).toBe(token)
  })
  it('rejects foreign, malformed or ambiguous links before opening the browser',()=>{
    for(const input of [null, {}, 'not a link',prefix.replace('https:','http:'),prefix.replace('wtr-lab.com','wtr-lab.com.invalid'),
      prefix.replace('wtr-lab.com','someone@wtr-lab.com'),prefix.replace('wtr-lab.com','wtr-lab.com:9080'),
      prefix.replace('magic-link','reset'),prefix+'#other',prefix+'&token='+token,prefix+'&callbackUrl=evil',
      prefix+'&target=//other.invalid',prefix+'&target=https%3A%2F%2Fexample.org',prefix+'&'+target+'&'+target,
      prefix+'&target=%2Fen%2F..%2Flogin',prefix+'%0A',prefix.replace(token,'tiny'),prefix+' '.repeat(2049)])
      expect(wtrMagicToken(input)).toBeUndefined()
  })
})
