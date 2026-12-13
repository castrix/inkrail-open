import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { webkit } from 'playwright'
import sharp from 'sharp'
import { withDemoServer } from '../tests/demo-server.mjs'
import { jacket } from './demo-jackets.mjs'

const shelves = ['Novels','Manga','Weekend'].map((name,i) => ({
  id:'s'+i,name,isPrivate:i===2,_count:{novels:[5,4,2][i]},visibleCount:[5,4,2][i]
}))
const names = ['Midnight Express','Harbor Lights','Paper Skies','Bell Tower','The Orchard','Winds of June','Seven Tides','Autumn Gate','City of Stars']
const authors = ['Haru Mori','Ren Chiba','Lin Wei','Aya Sora','Lena Park','Kei Han','Niko Ren','Yuna Nara','Eli Shin']
const subjects = ['Adventure','Mystery','Fantasy','Fantasy','Slice of life','Adventure','Mystery','Historical','Drama']
const books = names.map((name,i) => ({
  id:'b'+i, slug:'demo-'+i, titleOriginal:name, author:authors[i], category:subjects[i], sourceLanguage:'en',
  mediaType:i%2 ? 'MANGA' : 'NOVEL', contentRating:'SAFE', sourceStatus:i%3 ? 'Ongoing' : 'Complete',
  sourceSite:i%2 ? 'mangadex' : 'novelping', sourceNovelId:'book-'+i, coverUrl:'/demo/cover-'+i,
  chapterCount:[24,96,83,142,12,51,36,105,17][i], scrapedCount:i===0 ? 24 : i*2,
  downloadedPageCount:[0,64,0,142,0,16,0,105,0][i], libraries:[shelves[i%2]],
  libraryEntries:[{library:shelves[i%2]}], tags:[subjects[i],'Travel','Friendship']
}))
const chapters = ['A platform in the rain','The ticket inspector','Silver crossing','Into the pass','Ferry to the stars','A visitor at midnight','The paper lantern','Where the winds turn','Warm tea','Night signals','The long way home','The lake of mirrors','An open window','The orchard','Under a new moon','The glass bridge','Moonlight','A secret','Paper boats','Lost in the city','Snow on the tracks','Another station','Open water','The last departure'].map((title,i) => ({
  id:'c'+i,sourceChapterId:'c'+i,position:i+1,titleOriginal:title,title,scrapeStatus:'COMPLETED',translations:[],paragraphs:[]
}))
const novel = {...books[0],wordCountLabel:'62k words',tagsJson:JSON.stringify(books[0].tags),firstChapter:chapters[0],
  description:'Each midnight, a train arrives at a station erased from the map. Its youngest conductor has one night to find the missing passengers.', downloaded:24 }
const pages = Array.from({length:96},(_,i)=>({id:'p'+i,sourcePageId:'p'+i,position:i+1,downloadStatus:i<64?'COMPLETED':'PENDING'}))
const manga = {...books[1],coverPath:'demo',sourceName:'MangaDex',mangaPages:pages,wordCountLabel:null,
  description:'A lighthouse keeper finds an undelivered letter in the lantern room. Across the bay, a light begins to answer.',
  mangaChapters:['The letter','Fog signal','Ferry crossing','Glass bottles','A light at sea','The reply'].map((title,i)=>({
    sourceChapterId:'m'+i, titleOriginal:title, position:i+1, sourcePageIds:pages.slice(i*16,i*16+16).map(p=>p.sourcePageId)
  }))
}
const publisher = 'cfc683ef1fc8e8504bbdb899ba839116eb6deb120b7aa07e18ca91bf1f624436'
const repo = { id:publisher,name:'Inkrail sources',kind:'inkrail',url:'https://raw.githubusercontent.com/castrix/inkrail-sources/main/repository/index.json',badge:'Inkrail',count:6,fingerprint:publisher,updated:Date.parse('2027-01-16T14:00:00Z') }
const catalog = [
  ['mangadex','MangaDex','MD','MANGA','all','1.2.0'],
  ['novelping','NovelPing','NP','NOVEL','en','1.1.2'],
  ['twkan','TWKAN','T','NOVEL','zh-Hant','1.1.1'],
  ['wtr-lab','WTR-LAB','WT','NOVEL','en','1.0.1'],
  ['example-manga','Example Manga (synthetic)','E','MANGA','en','1.0.0'],
  ['example-novel','Example Novel (synthetic)','E','NOVEL','en','1.0.0']
].map(([id,name,icon,mediaType,language,version])=>({
  id,name,icon,mediaType,language,version,publisher,repoBadge:repo.badge,repository:repo.name,extensionId:id,
  contentRating:'SAFE',enabled:true,filters:[],capabilities:['search','browse'],configurable:id==='mangadex'
}))
const installed = catalog.slice(0,4)
const sources = [...installed,{...catalog[0],id:'archive',extensionId:'archive',name:'Archive Collection',icon:'A',builtIn:true,configurable:false,repoBadge:'Built-in'}]
const summary = { sources,installed,available:catalog.slice(4),repositories:[repo],owner:true,runtime:true,catalogUpdated:42 }
const defaults={novel:1,manga:1,torrent:1,archive:1,translation:2,image:0}
const zero=Object.fromEntries(Object.keys(defaults).map(k=>[k,0]))
const busy={...zero,novel:1,manga:2,translation:1}
const live={...busy,translation:2}
const workers={ enabled:Object.keys(defaults),managed:true,defaults,desired:defaults,dynamic:['novel','manga','torrent','archive'],
  target:live,live,busy,starting:zero,draining:zero,warning:'',
  budget:{cpuPercent:28,threads:16,freeMiB:10240,totalMiB:16384,largestWorkerMiB:330,limit:16,estimated:12,reservedMiB:2048,perWorkerMiB:512,memorySlots:16,warmSlots:19}
}
const schedules = books.map((novel,i)=>({
  id:'schedule-'+i,enabled:i!==4,localTime:'0'+(5+i%4)+':00',timezone:'Asia/Jakarta',
  nextRunAt:'2027-01-16T23:00:00.000Z',lastRunAt:'2027-01-15T23:00:00.000Z',
  lastStatus:'SUCCESS',novel,result:{added:i%3,queued:i%3,total:novel.chapterCount}
}))
const work = ['novel','manga','manga','translation'].map((category,i)=>({
  id:'j'+i,category,status:'RUNNING',isWorking:true,canResume:false,novel:books[[2,1,5,4][i]],
  type:['SCRAPE_CHAPTERS','DOWNLOAD_MANGA','DOWNLOAD_MANGA','TRANSLATE_CHAPTER'][i],
  progress:[15,32,12,3][i],total:[30,96,51,12][i],createdAt:'2027-01-16T14:11:00.000Z'
}))

const archive = { ...manga, sourceSite:'archive', sourceName:'Archive Collection', slug:'jacket-box',
  titleOriginal:'The Jacket Collection', mangaChapters:[], mangaPages:pages.slice(0,27).map((p,i)=>({
    ...p, id:'jacket-'+i,sourcePageId:'prints/'+(i+1)+'.jpg',downloadStatus:'COMPLETED'
  }))
}
const reading = {
  chapter:{...chapters[0],novelId:novel.id,novel:{...novel,targetLanguage:'Indonesian'}},
  source:{title:chapters[0].title,paragraphs:[
    'The first drop of rain hit the glass roof at eleven fifty-nine. By midnight, the station was full of people.',
    'Mira looked up from the timetable. She had counted the benches an hour ago. There were six, all empty, and the only footsteps on the platform had been her own.',
    'Now a woman with a blue suitcase was asking for a ticket to the sea.',
    '“The last train left in October,” Mira said.',
    '“I know.” The woman shook the rain from her sleeves. “I was on it.”'
  ]},
  translation:{title:'Peron di tengah hujan',paragraphs:[
    'Tetes hujan pertama jatuh di atap kaca pukul sebelas lewat lima puluh sembilan. Tepat tengah malam, stasiun itu penuh sesak.',
    'Mira mengangkat wajah dari jadwal kereta. Sejam lalu ia menghitung bangku di peron. Ada enam, semuanya kosong. Hanya langkah kakinya sendiri yang terdengar.',
    'Kini seorang perempuan berkoper biru meminta selembar tiket ke tepi laut.',
    '“Kereta terakhir berangkat bulan Oktober,” kata Mira.',
    '“Aku tahu.” Perempuan itu mengibaskan air hujan dari lengan bajunya. “Aku naik kereta itu.”'
  ]},
  entities:[],dictionary:{entryCount:0,status:'NOT_STARTED',error:null},translationStatus:'TRANSLATED',next:{id:'c1'},previous:null
}

function sample(url) {
  const p=url.pathname
  if(p==='/api/auth/me')return {owner:true}
  if(p==='/api/library')return {items:books,total:books.length,allCount:books.length,hasMore:false}
  if(p==='/api/libraries')return shelves
  if(p==='/api/libraries/recycle-bin')return []
  if(p==='/api/browse')return summary
  if(p==='/api/browse/repositories')return {owner:true,items:[repo]}
  if(p==='/api/browse/catalog')return {entries:[],total:0,more:false,page:1,updated:42,languages:['all','en','zh-Hant']}
  if(p==='/api/sources')return sources
  if(p.endsWith('/features'))return {translation:true}
  if(p.endsWith('/overview'))return novel
  if(p.endsWith('/reference'))return {entries:[],characterVisuals:[]}
  if(p.endsWith('/chapters'))return {items:chapters,page:1,pageCount:1,pageSize:50,total:24,localCount:24,directoryCount:24}
  if(p==='/api/manga/demo-1')return manga
  if(p==='/api/manga/jacket-box')return archive
  if(p==='/api/chapters/c0')return reading
  if(p==='/api/downloads/baidu')return {cdn:false}
  if(p==='/api/browser/sessions')return {owner:true,local:true,canControl:true,remoteEnabled:false,sources:installed.slice(2).map(item=>({...item,waiting:0,running:false,host:item.id+'.example'}))}
  if(p.endsWith('/browser'))return {status:'CLOSED',checkedAt:Date.now(),canClose:false}
  if(p==='/api/schedules')return {items:schedules,translation:true}
  if(p.endsWith('/worker-count'))return 4
  if(p==='/api/jobs/workers')return workers
  if(p==='/api/jobs/active')return {items:work,total:4,counts:busy}
  if(p==='/api/jobs'){
    const category=url.searchParams.get('category')||'manga'
    const items=work.filter(item=>item.category===category)
    return {category,items,counts:busy,total:items.length,queueTotal:items.length,
      history:{page:1,pageSize:5,pageCount:1,total:0},hasMore:false,attention:0,resumable:0}
  }
  return {}
}

const path = 'public/docs-media'
await mkdir(path, {recursive:true})
await withDemoServer(async ({origin}) => {
  const browser=await webkit.launch()
  const errors=[]
  try {
    const p=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,
      deviceScaleFactor:2,serviceWorkers:'block',reducedMotion:'reduce',locale:'en-US',timezoneId:'Asia/Jakarta'})
    p.setDefaultTimeout(9000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.clock.setFixedTime(new Date('2027-01-16T14:13:00Z'))
    await p.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url()), pathname=url.pathname
      if(url.origin!==origin)return route.abort()
      if(req.resourceType()==='image' && (pathname.startsWith('/demo/')||pathname.startsWith('/api/'))){
        const id=Number(pathname.match(/(?:cover-|jacket-|\/b)(\d+)/)?.[1] || (p.url().includes('/manga/')?1:0))
        const artwork = pathname.includes('jacket-') ? jacket(id, '', true) : jacket(id,names[id])
        return route.fulfill({contentType:'image/svg+xml',body:artwork})
      }
      if(pathname.startsWith('/api/'))return route.fulfill({json:sample(url)})
      if(req.method()!=='GET')return route.abort()
      return route.continue()
    })
    await p.goto(origin+'/login')
    await p.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$router)
    await p.evaluate(()=>localStorage.setItem('inkrail:browse-options',JSON.stringify({last:'wtr-lab',pinned:['mangadex','novelping'],languages:['en','all','zh-Hant','zh']})))
    const go = async target => p.evaluate(to=>document.getElementById('__nuxt').__vue_app__.config.globalProperties.$router.push(to),target)
    async function capture(name, target, selector) {
      if(target)await go(target)
      if(selector)await p.locator(selector).first().waitFor()
      await p.evaluate(async()=>{
        await document.fonts.ready
        await Promise.all([...document.images].filter(img=>img.getBoundingClientRect().top < innerHeight).map(img=>img.decode().catch(()=>{})))
      })
      await p.waitForTimeout(530)
      const issues=await p.evaluate(()=>({
        missing:[...document.images].filter(i=>i.getBoundingClientRect().top<innerHeight&&i.clientWidth&&!i.naturalWidth).length,
        overflow:document.documentElement.scrollWidth-innerWidth
      }))
      assert.deepEqual(issues,{missing:0,overflow:0},name+' '+JSON.stringify(issues))
      assert.deepEqual(errors,[])
      const img=await p.screenshot({animations:'disabled'})
      const result=await sharp(img).webp({quality:93,smartSubsample:true}).toFile(path+'/'+name+'.webp')
      assert.equal(result.width,804)
      assert.equal(result.height,1748)
      console.log(name, result.width, result.height)
    }
    await capture('library','/library','.shelf-books.list[aria-busy="false"]')
    await p.getByRole('button',{name:'Grid view'}).tap()
    await capture('shelves',null,'.shelf-books.grid')
    await capture('browse','/sources','.browse-tabs')
    await capture('extensions','/extensions','.browse-tabs')
    await capture('repositories','/repositories','h1')
    await capture('manga','/manga/demo-1','button[aria-label="Sync now"]')
    await capture('novel','/novels/demo-0','h1')
    await capture('workers','/admin','#worker-activity-translation')
    await capture('schedules','/schedules/novels','article.sync-row')
    await capture('display','/settings','#display-heading')
    await go('/manga/jacket-box')
    const more=p.locator('button[aria-controls="gallery-page-previews"]')
    await more.waitFor()
    await more.evaluate(button=>button.scrollIntoView({block:'end'}))
    await p.waitForTimeout(300)
    await capture('archive',null,'#gallery-page-previews')
    await go('/novels/demo-0/chapters/c0')
    await p.locator('[data-reader-paragraph]').first().waitFor()
    await p.getByLabel('Reading mode').selectOption('translation')
    await capture('reader',null,'[data-reader-paragraph]')
  } finally { await browser.close() }
})
