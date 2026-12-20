import { appendFile, readFile } from 'node:fs/promises'
const base = 'https://reels.example.test'
function clip(index) {
  const username = index % 3 === 2 ? 'Tara.Studio' : index % 3 ? 'River' : 'river'
  const id = 'sample' + index
  const wide = index === 2 || index === 5 || index === 11
  return {
    id, username, displayName: 'River Studios', bio: 'Notes from the road',
    url: base + '/watch/' + id, creatorUrl: base + '/users/' + username,
    description: 'Sunrise over the coast. ' + (index % 2 ? 'The first ferry is crossing the bay.' : 'A quiet morning on the trail.'),
    tags: ['Travel', index % 2 ? 'Ocean View' : 'Forest', 'Seaside', 'Open Road', 'Summer', 'Photography'],
    views: 109520, likes: 2913, verified: index % 2 === 0, createdAt: 1794000000,
    width: wide ? 640 : 360, height: wide || index === 7 ? 360 : 640, duration: 8, hasAudio: index % 2 === 0, hasPoster: true, hasHD: true
  }
}
export default {
  async metadata() { throw Error('Open the reel feed') },
  async search() {
    return { results: [0,1,2].map(clip).map(item=>({
      reel:true,sourceNovelId:item.id,sourceUrl:item.url,titleOriginal:'@'+item.username,tags:item.tags
    })),hasNext:false }
  },
  async reels(input, { config = {} } = {}) {
    const { action, page, q, mode } = input
    if (action === 'feed') {
      const clips = Array.from({ length: 12 }, (_, i) => clip(i + (page - 1) * 12))
      return {
        clips: clips.filter(item => mode === 'clip' ? item.id === q : mode === 'creator' ? item.username.toLowerCase() === q.toLowerCase() :
          mode === 'tags' ? q.split(',').every(tag => item.tags.includes(tag)) : q !== 'empty'),
        page, hasNext: mode !== 'clip' && page < 3, related: config.tags || ['Travel', 'Summer', 'Ocean View']
      }
    }
    if (action === 'discover') {
      if (config.tags && input.kind === 'tags') return {
        items:Array.from({length:24}, (_,i) => ({ key:(q||'Garden')+(i+1), label:(q||'Garden')+(i+1), count:1600+i })), hasNext:false
      }
      const list = input.kind === 'tags' ? ['Ocean View', 'Travel', 'Summer', 'Forest'] : input.kind === 'creators' ? ['River', 'Tara.Studio'] : ['Roadtrips']
      return { items: list.filter(t => t.toLowerCase().includes(q.toLowerCase())).map(key => ({ key, label:key, count:300 })), hasNext:false }
    }
    if (action === 'clip') return clip(Number(input.id.slice(6)))
    if (action === 'poster') return { kind:'image', base64:(await readFile(new URL('poster.jpg',import.meta.url))).toString('base64') }
    if (action === 'media') {
      // 11 deliberately has incorrect source dimensions to exercise the decoded aspect ratio.
      const wide = input.id === 'sample2' || input.id === 'sample5'
      const file = wide ? 'wide.mp4' : input.id === 'sample7' ? 'square.mp4' : 'test.mp4'
      const video = await readFile(new URL(file,import.meta.url))
      if (config.logTransfers) await appendFile(new URL('transfers.log',import.meta.url),
        [input.id, input.start, Math.min(video.length,input.end+1)].join(' ')+'\n')
      return { kind: 'video', type:'video/mp4', start:input.start, total:video.length, base64:video.subarray(input.start, input.end + 1).toString('base64') }
    }
    throw Error('Unknown action')
  }
}
