// Thread collections use Archive Collection's existing manga reader, storage,
// backups and library lifecycle. IDs contain no download URLs or credentials.
export function threadKey(source:string,id:string) {
  return 'forum:'+source+':'+id
}

export function threadOrigin(key?:string) {
  const match=key?.match(/^forum:([a-z][a-z0-9._-]{0,79}):([1-9]\d{0,18})$/)
  if(match)return {source:match[1]!,id:match[2]!}
}

export type ThreadOrigin={source:string;id:string}
export type PostOrigin={post:string;page:number;number?:number}
export function threadPath(origin:ThreadOrigin,entry?:PostOrigin) {
  return '/sources/'+encodeURIComponent(origin.source)+'#thread-'+origin.id+'-'+(entry ? entry.page+'-post-'+entry.post : 'latest')
}

// The media extension is intentionally last. The existing gallery, page
// reader and cloud restore all use it to distinguish stills, video and audio.
export function memberKey(file:string,digest:string,origin:PostOrigin,index:number,extension:string,packed=false) {
  return ['post',file,digest,origin.page,origin.post,origin.number || 0,(packed?'z':'')+index].join('-')+'.'+extension
}
const pattern=/^post-([a-f0-9]{64})-([a-f0-9]{64})-(\d{1,6})-(\d{1,19})-(\d+)-(z?)(\d+)\.([a-z0-9]{2,5})$/
export function threadMember(key:string) {
  const match=pattern.exec(key)
  if(!match)return
  return {file:match[1]!,digest:match[2]!,page:Number(match[3]),post:match[4]!,number:Number(match[5]) || undefined,packed:!!match[6],index:Number(match[7])}
}

export type SavedThreadPage = {
  id:string; sourcePageId:string; position:number; post:NonNullable<ReturnType<typeof threadMember>>
}

export function threadItemName(key:string) {
  const item=threadMember(key)
  return item?'Post '+(item.number || item.post)+' · '+item.index+'.'+key.split('.').at(-1):key
}
