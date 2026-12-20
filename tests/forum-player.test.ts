import { describe, expect, it } from 'vitest'
import { forumPlayer, streamAddress } from '../utils/forum-player'
import type { ForumMedia } from '../shared/utils/forum'

type Item=Extract<ForumMedia,{kind:'embed'}>
const phone={origin:'http://192.0.2.1:4010',width:402,height:874}
const site={...phone,origin:'https://reader.example.org'}
const get=(provider:Item['provider'],key:string,extra:Partial<Item>={},screen=phone)=>forumPlayer({kind:'embed',provider,key,...extra},screen)
describe('Forum video destinations',()=>{
  it('selects the streaming player for HLS and DASH, without allowing private or local targets',()=>{
    for(const ext of ['m3u8','mpd']) {
      expect(get('External','stream',{href:'https://public.example.org/live.'+ext+'?segment=1'})?.stream).toBe(true)
    }
    expect(streamAddress('https://cdn.example.org/part.m4s',site.origin)).toBe(true)
    for(const href of ['http://host.example.org/part','https://reader.example.org/api','https://simpcity.cr/logout','https://10.0.0.2/part','https://private.lan/part','file:///clip','data:text/plain,foo']) {
      expect(streamAddress(href,site.origin)).toBe(false)
    }
  })
  it('keeps private watch locations out of YouTube embed URLs, with the original timestamp',()=>{
    expect(get('YouTube','abc_1234567',{start:73,href:'https://youtu.be/abc_1234567?t=73&list=ignored'})).toMatchObject({
      url:'https://www.youtube-nocookie.com/embed/abc_1234567?playsinline=1&start=73',trusted:true,originReferrer:true
    })
    expect(get('YouTube','abc_1234567',{}, {...phone,width:160})).toBeUndefined()
  })
  it('sets the actual Twitch parent and enforces size and scheme requirements',()=>{
    expect(get('Twitch','abc')).toBeUndefined()
    expect(get('Twitch','abc',{}, {...site,width:375})).toBeUndefined()
    expect(get('Twitch','abc',{}, {...site,height:280})).toBeUndefined()
    expect(get('Twitch','clip456',{href:'https://clips.twitch.tv/embed?parent=wrong.test'},site)?.url).toBe('https://clips.twitch.tv/embed?parent=reader.example.org&autoplay=false&clip=clip456')
    expect(get('Twitch','railway',{variant:'channel'},site)?.url).toContain('channel=railway')
    expect(get('Twitch','1234',{variant:'vod',start:15},site)?.url).toContain('video=v1234&time=15s')
  })
  it('preserves private Vimeo link hashes, timestamps and custom Dailymotion player IDs',()=>{
    expect(get('Vimeo','345678',{href:'https://vimeo.com/345678/abcdef1234',start:123})?.url).toBe('https://player.vimeo.com/video/345678?h=abcdef1234&dnt=1#t=123s')
    expect(get('Dailymotion','movie123',{href:'https://geo.dailymotion.com/player/p123.html?video=movie123&params=ignored'})?.url).toBe('https://geo.dailymotion.com/player/p123.html?video=movie123')
  })
  it.each([
    ['Streamable','https://streamable.com/e/id333'],
    ['Turbo','https://turbo.cr/embed/id333'],
    ['RedGIFs','https://www.redgifs.com/ifr/id333'],
    ['Giphy','https://giphy.com/embed/id333/video'],
    ['Dailymotion','https://www.dailymotion.com/embed/video/id333']
  ] as const)('uses a fixed origin for %s',(site,url)=>{
    expect(get(site,'id333',{href:'https://other.example.com/?dest=bad'})?.url).toBe(url)
  })
  it('isolates generic players while retaining a usable canonical player URL',()=>{
    const href='https://another.example.org/watch/clip'
    expect(get('External','player',{href})).toMatchObject({url:href,trusted:false,originReferrer:false})
    expect(get('External','player',{href:'https://streamtape.com/v/abc',player:'https://streamtape.com/e/abc'})).toMatchObject({url:'https://streamtape.com/e/abc',trusted:false})
    expect(get('External','player',{href:'https://www.tiktok.com/player/v1/1234567890'})).toMatchObject({portrait:true,trusted:true})
    for(const src of ['https://www.tiktok.com.example.org/player/v1/1234567890','https://www.tiktok.com/redirect','https://www.tiktok.com/player/v1/1234567890?relay=Other']) {
      expect(get('External','player',{href:src})?.trusted).toBe(false)
    }
  })
  it('never grants an unsafe destination a player',()=>{
    for(const href of ['javascript:bad()','data:text/html,test','http://test.example.com/embed/demo','https://127.0.0.1/test','https://localhost','https://simpcity.cr/logout','https://user:pass@other.example.com/video','https://app.lan/embed/demo','https://reader.example.org/profile','https://user.example.com:8443/','https://user.example.com/%2Flogin','https://user.example.com/flash.swf']) {
      expect(get('External','player',{href},site)).toBeUndefined()
      expect(get('External','player',{href:'https://example.org/',player:href},site)).toBeUndefined()
    }
    expect(get('YouTube','../exploit')).toBeUndefined()
  })
})
