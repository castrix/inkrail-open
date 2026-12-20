import assert from 'node:assert/strict'
import {readFile, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {chromium,webkit} from 'playwright'
import {launchReelServer} from './fixtures/reel-server.mjs'

const server=await launchReelServer(process.argv[2]||'.output',{logTransfers:true})
const {origin,headers,root}=server
const log=join(root,'extensions','packages','reeldemo','transfers.log')
const api=async(path,body)=>{
  const response=await fetch(origin+'/api/'+path,{headers,...(body&&{method:'POST',body:JSON.stringify(body)})})
  assert.equal(response.status,200,path)
  return response.json()
}
const setSource=enabled=>api('extensions',{action:enabled?'enable':'disable',source:'reeldemo'})
async function check(engine,saved) {
  const browser=await engine.launch()
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
    page.setDefaultTimeout(16000)
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.context().addCookies([{name:'inkrail_session',value:headers.cookie.split('=')[1],url:origin}])
    await page.addInitScript(()=>{
      localStorage.setItem('inkrail:show-adult-content','true')
      localStorage.setItem('inkrail:reel-auto-flip','true')
    })
    const flip=page.getByRole('button',{name:'Auto Flip',exact:true})
    const buffered=async(id,postures,local)=>{
      await page.waitForFunction(({id,postures,local})=>{
        const videos=[...document.querySelectorAll('.reel-slide video')]
        const track=document.querySelector('.reel-track')
        return document.querySelector('main')?.dataset.activeClip==='sample'+id &&
          videos.length===postures.length && videos.filter(v=>!v.paused).length===1 &&
          videos.every((v,i)=>{
            const rotated=getComputedStyle(v).transform!=='none'
            const rect=v.getBoundingClientRect()
            return v.preload==='auto' && v.readyState>=3 && v.videoWidth>0 &&
              v.currentSrc.includes('/api/manga/pages/')===local &&
              rotated===postures[i] && rotated===(v.videoWidth>v.videoHeight) &&
              Math.abs(rect.width-track.clientWidth)<1 && Math.abs(rect.height-track.clientHeight)<1 &&
              (v.parentElement.getAttribute('aria-hidden')==='false' ? !v.paused : v.paused && v.muted)
          })
      },{id,postures,local})
    }
    try {
      await writeFile(log,'')
      if(saved) {
        await page.goto(origin+'/'+saved+'?view=grid&downloaded=1')
        await page.locator('[data-id="sample8"] .saved-play').tap()
        // Newest first: 11 has incorrect source dimensions, then landscape 2,
        // portrait 8, landscape 5, portrait 14. All five files are offline.
        await buffered(8,[false,true,false,true,false],true)
      }else{
        await page.goto(origin+'/sources/reeldemo/explore')
        await page.locator('.tile[data-id="sample3"]').tap()
        await buffered(3,[false,true,false,false,true],false)
      }
      const track=page.locator('.reel-track')
      const pos=await track.evaluate(el=>el.scrollTop/el.clientHeight)
      assert.ok(Math.abs(pos-(saved?2:3))<.01)
      const seen=[...new Set((await readFile(log,'utf8')).split('\n').filter(Boolean).map(line=>line.split(' ')[0]))].sort()
      assert.deepEqual(seen,saved?[]:['sample1','sample2','sample3','sample4','sample5'])
      const neighbors=await page.locator('.reel-slide video').elementHandles()
      assert.equal(await flip.evaluate(btn=>getComputedStyle(btn).transform),'none')
      await flip.tap()
      await page.waitForFunction(()=>[...document.querySelectorAll('.reel-slide video')].every(v=>getComputedStyle(v).transform==='none'))
      await flip.tap()
      await page.waitForFunction(()=>[...document.querySelectorAll('.reel-slide video')].filter(v=>getComputedStyle(v).transform!=='none').length===2)
      await page.keyboard.press('ArrowUp')
      await page.waitForFunction(()=>document.querySelector('main')?.dataset.activeClip==='sample2')
      assert(await neighbors[1].evaluate(v=>v.isConnected && getComputedStyle(v).transform!=='none'))
      await page.keyboard.press('ArrowDown')
      await buffered(saved?8:3,saved?[false,true,false,true,false]:[false,true,false,false,true],!!saved)
      assert(await neighbors[2].evaluate(v=>v.isConnected&&!v.paused&&getComputedStyle(v).transform==='none'))
      if(saved){
        await page.keyboard.press('ArrowDown')
        await buffered(5,[true,false,true,false],true)
        assert(await neighbors[3].evaluate(v=>v.isConnected&&!v.paused&&getComputedStyle(v).transform!=='none'))
        assert.equal(await readFile(log,'utf8'),'')
      }
      assert.deepEqual(errors,[])
      console.log(engine.name(),saved?'Library offline':'source','two previous and two next ready, pre-rotated, controls upright, both swipe directions OK')
    } catch(e) {
      console.log(engine.name(),saved?'library':'source',page.url(),errors,await page.locator('.reel-slide video').evaluateAll(videos=>videos.map(v=>[v.parentElement.ariaPosInSet,v.readyState,v.preload,v.paused,v.muted,v.videoWidth,v.videoHeight,getComputedStyle(v).transform])))
      throw e
    }
  }finally{await browser.close()}
}
try {
  for(const engine of [chromium,webkit])await check(engine)
  const ids=[]
  let path
  for(const n of [14,5,8,2,11]){
    const state=await api('sources/reeldemo/reels/save',{id:'sample'+n,download:false})
    ids.push(state.pageId)
    path='reels/'+state.slug
  }
  await api(path,{action:'download',pageIds:ids})
  for(let i=0;i<80;i++){
    if((await api(path+'?downloaded=1')).clips.length===5)break
    await wait(250)
  }
  assert.equal((await api(path+'?downloaded=1')).clips.length,5)
  await setSource(false)
  for(const engine of [chromium,webkit])await check(engine,path)
} finally {await server.close()}
