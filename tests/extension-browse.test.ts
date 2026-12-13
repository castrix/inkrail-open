import { describe, expect, it, vi } from 'vitest'
import { itemKey, filterLanguages, languageRow, languageOptions, matchesBrowseQuery, matchesLanguage, preferredVariants } from '../shared/utils/browse'
import { bridgeId, isBridgeSource, sourceOrder, tachiyomiPublisher } from '../shared/utils/tachiyomi'
import { parseCatalog } from '../server/services/tachiyomi/catalog'
import { preferenceField, validPreference } from '../server/services/tachiyomi/preferences'
import { recentRequests } from '../server/services/recent-requests'
import { invalidateSource, sourceRevision } from '../server/services/source-revisions'

const id = '2499283573021220255'
const edition = { id, name: 'MangaDex', language: 'en', homeUrl: 'https://example.com' }
const pkg = {
  packageName: 'eu.kanade.tachiyomi.extension.all.mangadex', versionName: '1.6.4',
  extensionLib: '1.6', name: 'MangaDex', versionCode: 4, contentWarning: 'CONTENT_WARNING_MIXED',
  resources: { jarUrl: 'https://github.com/keiyoushi/extensions/releases/download/example/package.jar' },
  sources: [edition, { ...edition, language: 'id', id: '7092564075864646823' }]
}
const catalog = (item: unknown) => ({ signingKey: tachiyomiPublisher.signingKey, extensionList: { extensions: [item] } })
describe('extension catalogs and source identity', () => {
  it('retains 64-bit source IDs and rejects legacy, malformed and unrelated feeds', () => {
    const item = parseCatalog(catalog(pkg))[0]!
    expect(item.rating).toBe('MIXED')
    expect(item.sources[0]?.id).toBe(id)
    expect(isBridgeSource(bridgeId(id))).toBe(true)
    expect(isBridgeSource(bridgeId('1/2'))).toBe(false)
    expect(() => parseCatalog({ ...catalog(pkg), signingKey: 'another' })).toThrow('publisher')
    expect(() => parseCatalog(catalog({ ...pkg, extensionLib:'1.4' }))).toThrow()
    expect(() => parseCatalog(catalog({ ...pkg, resources:{ jarUrl:'https://example.com/other.jar' } }))).toThrow()
    expect(() => parseCatalog(catalog({ ...pkg, sources:[{ ...edition, id:Number(id) }] }))).toThrow()
  })
  it('keeps one Chinese switch for saved preferences, local sources and extension variants', () => {
    const scripts = ['zh', 'zh-Hant', 'zh-Hans', 'zh-TW', 'zh_CN', 'ZH-hk', 'zh-Hant-TW']
    expect(languageOptions(scripts).map(row => row.id)).toEqual(['zh'])
    expect(filterLanguages(['en', 'zh-Hant', 'id', 'zh-CN'])).toEqual(['en','zh','id'])
    expect(languageRow('zh-Hant').label).toContain('Traditional')
    expect(languageRow('zh-Hans').label).toContain('Simplified')
    for (const language of scripts) {
      expect(matchesLanguage({language}, ['zh'])).toBe(true)
      expect(matchesLanguage({language}, ['en', 'all'])).toBe(false)
    }
    const sources = [{...edition,language:'zh-Hant'}, {...edition,language:'zh-CN',id:'2'}]
    expect(matchesLanguage({language:'all',sources}, ['zh'])).toBe(true)
    expect(preferredVariants({ ...edition, sources, repository:'Repo', repoBadge:'RE' }, ['zh-Hans'], 'en')).toEqual([id,'2'])
  })
  it('distinguishes equal names by publisher and handles multi-language packages', () => {
    const one = { ...edition, repoBadge:'KEI', repository:'Keiyoushi', language:'all', sources:pkg.sources }
    const two = { ...one, repoBadge:'Inkrail', repository:'Inkrail sources' }
    expect(itemKey(one)).not.toBe(itemKey(two))
    expect([one,{ ...one,name:'Novel' },two].sort(sourceOrder)).toEqual([two,one,{ ...one,name:'Novel' }])
    expect(matchesBrowseQuery(one,'kei')).toBe(true)
    expect(matchesBrowseQuery(one,'inkrail')).toBe(false)
    expect(matchesLanguage(one,['id'])).toBe(true)
    expect(matchesLanguage(one,['all'])).toBe(true)
    expect(matchesLanguage(one,['ko'])).toBe(false)
    expect(preferredVariants(one,['id'],'en')).toEqual([pkg.sources[1]!.id])
    expect(preferredVariants({ ...one, selected:[id] },['id'],'en')).toEqual([id])
    const options = languageOptions(['zh-Hant','id','en','English','Multi','und'])
    expect(options[0]!.id).toBe('all')
    expect(options.map(s => s.id).sort()).toEqual(['all','en','id','zh'])
    const labels = options.slice(1).map(s => s.label)
    expect(labels).toEqual([...labels].sort((a,b) => a.localeCompare(b,'en')))
  })
})
describe('extension preferences', () => {
  it('validates switch, list and set values, omitting hidden and sensitive values', () => {
    const props = { title:'Quality', entryValues:['low','high'], entries:['Low','High'] }
    const list = { type:'ListPreference', props }
    expect(validPreference(list,0,'low')).toBe(true)
    expect(validPreference(list,0,'unknown')).toBe(false)
    expect(validPreference({type:'SwitchPreferenceCompat',props},0,'true')).toBe(true)
    expect(validPreference({type:'SwitchPreferenceCompat',props},0,'yes')).toBe(false)
    expect(validPreference({type:'MultiSelectListPreference',props},0,'["low","high"]')).toBe(true)
    expect(validPreference({type:'MultiSelectListPreference',props},0,'["low","low"]')).toBe(false)
    expect(validPreference({type:'MultiSelectListPreference',props},0,'not-json')).toBe(false)
    expect(validPreference({...list, props:{ ...props,enabled:false }},0,'high')).toBe(false)
    expect(preferenceField({...list, props:{ ...props,visible:false }},0)).toBeUndefined()
    expect(preferenceField({ type:'EditTextPreference', props:{title:'API key',currentValue:'test-value'} },1))
      .toMatchObject({ position:1, secret:true, value:'' })
  })
  it('does not reuse old results after a settings update, or duplicate an in-flight refresh', async () => {
    const recent = recentRequests<number>(5,30_000)
    const key = () => id + ':' + sourceRevision(id)
    const load = vi.fn(async () => 42)
    await recent(key(),load)
    await recent(key(),load)
    expect(load).toHaveBeenCalledTimes(1)
    invalidateSource(id)
    await recent(key(),load)
    const refresh = recent(key(),load,true)
    expect(recent(key(),load,true)).toBe(refresh)
    await refresh
    expect(load).toHaveBeenCalledTimes(3)
  })
})
