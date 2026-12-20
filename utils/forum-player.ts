import type { ForumMedia } from '~/shared/utils/forum'

type Embed=Extract<ForumMedia,{kind:'embed'}>
type Screen={origin:string;width:number;height:number}
export type ForumPlayer = {
  url:string
  host:string
  trusted:boolean
  originReferrer:boolean
  portrait:boolean
  stream:boolean
}

function address(raw?:string) {
  if (!raw || raw.length>4096 || /[\x00-\x1f\\]/.test(raw))return
  try {
    const url=new URL(raw)
    if(url.protocol!=='https:' || url.username || url.password || url.port ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) ||
      /\.(?:local|lan|localhost|internal|home|arpa)$/i.test(url.hostname) || /%2f|%5c/i.test(url.pathname))return
    return url
  }catch{return}
}

// Re-check every manifest, segment and alternate URL. A playlist must
// never turn a video click into a request to the local Inkrail instance.
export function streamAddress(raw:string, origin:string) {
  const u=address(raw)
  return !!u && u.hostname!==new URL(origin).hostname && !/(^|\.)simpcity\.cr$/.test(u.hostname)
}

// Construct provider URLs instead of copying iframe HTML, permissions,
// callback origins or autoplay parameters from forum posts.
export function forumPlayer(item:Embed, screen:Screen):ForumPlayer|undefined {
  const key=item.key
  if(!/^[a-zA-Z0-9_-]{2,96}$/.test(key)) return
  const page=address(item.href)
  const parent=new URL(screen.origin)
  const seconds=Number.isInteger(item.start) && item.start!>0 && item.start!<604800 ? item.start! : 0
  let player:URL|undefined
  let trusted=false,originReferrer=false,portrait=false
  switch(item.provider) {
    case 'YouTube':
      if(key.length!==11 || screen.width<200 || screen.height<200)return
      player=new URL('https://www.youtube-nocookie.com/embed/'+key+'?playsinline=1')
      if(seconds)player.searchParams.set('start',String(seconds))
      trusted=originReferrer=true
      break
    case 'Twitch': {
      if(parent.protocol!=='https:' || !address(parent.origin) || screen.width<400 || screen.height<300)return
      player=new URL(item.variant?'https://player.twitch.tv/':'https://clips.twitch.tv/embed')
      player.searchParams.set('parent',parent.hostname)
      player.searchParams.set('autoplay','false')
      if(item.variant==='channel')player.searchParams.set('channel',key)
      else if(item.variant==='vod') {
        if(!/^\d+$/.test(key))return
        player.searchParams.set('video','v'+key)
        if(seconds)player.searchParams.set('time',seconds+'s')
      } else player.searchParams.set('clip',key)
      trusted=originReferrer=true
      break
    }
    case 'Vimeo': {
      if(!/^\d{2,16}$/.test(key))return
      player=new URL('https://player.vimeo.com/video/'+key)
      const hash=page?.searchParams.get('h') || page?.pathname.match(/^\/\d+\/([a-zA-Z0-9]+)\/?$/)?.[1]
      if(hash && /^[\w-]{6,64}$/.test(hash))player.searchParams.set('h',hash)
      player.searchParams.set('dnt','1')
      if(seconds)player.hash='t='+seconds+'s'
      trusted=originReferrer=true
      break
    }
    case 'Dailymotion': {
      const path=page?.hostname==='geo.dailymotion.com' && /^\/player\/[\w-]+\.html$/.test(page.pathname) ? page.pathname : undefined
      player=path ? new URL('https://geo.dailymotion.com'+path+'?video='+key) : new URL('https://www.dailymotion.com/embed/video/'+key)
      trusted=true
      break
    }
    case 'Streamable': player=new URL('https://streamable.com/e/'+key);trusted=true;break
    case 'RedGIFs': player=new URL('https://www.redgifs.com/ifr/'+key);trusted=true;break
    case 'Giphy': player=new URL('https://giphy.com/embed/'+key+'/video');trusted=true;break
    case 'Turbo': player=new URL('https://turbo.cr/embed/'+key);break
    case 'Cyberdrop': player=page;break
    case 'External': {
      player=item.player ? address(item.player) : page
      if(!player || !page)return
      // Only specific provider paths may use their own storage. Every
      // unfamiliar player is isolated in an opaque sandbox on explicit tap.
      portrait=(player.hostname==='www.tiktok.com' && /^\/player\/v1\/\d{8,24}$/.test(player.pathname)) ||
        (player.hostname==='www.instagram.com' && /^\/reel\/[\w-]{3,64}\/embed\/$/.test(player.pathname))
      trusted=(!player.search && !player.hash) && (portrait ||
        (player.hostname==='drive.google.com' && /^\/file\/d\/[\w-]{8,128}\/preview$/.test(player.pathname)))
      break
    }
    default:return
  }
  if(!player || !streamAddress(player.href,parent.origin) ||
     /\.(?:exe|swf|js|zip|pdf|apk)$/i.test(player.pathname))return
  return {url:player.href,host:player.hostname.replace(/^www\./,''),trusted,originReferrer,portrait,
    stream:/\.(?:m3u8|mpd)$/i.test(player.pathname)}
}
