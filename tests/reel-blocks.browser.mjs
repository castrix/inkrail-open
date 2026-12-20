import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { launchReelServer } from './fixtures/reel-server.mjs'

const ctx = await launchReelServer(process.argv[2] || '.output')
const { origin, headers } = ctx
const feed = 'sources/reeldemo/reels'
const blocks = feed + '/blocks'
const search = 'search?q=Travel&scope=sources&includeAdult=1&source=reeldemo'
const creators = feed + '/discover?kind=creators'
const api = async (route, body, status = 200, extra = {}) => {
  const response = await fetch(origin+'/api/'+route,{headers:{...headers,...extra},
    ...(body && {method:'POST',body:JSON.stringify(body)})})
  assert.equal(response.status,status,route+' '+response.status)
  return response.json()
}

async function checkStorage() {
  await api(blocks,{username:'../unsafe',blocked:true},400)
  await api(blocks,{username:'river',blocked:true},403,{origin:'https://another.example'})
  assert.deepEqual(await api(blocks),[])
  await Promise.all(['River','@river','RIVER','Tara.Studio'].map(username=>api(blocks,{username,blocked:true})))
  const stored=JSON.parse(await readFile(join(ctx.root,'settings','reels','blocked-reeldemo.json'),'utf8'))
  assert.deepEqual(stored.map(name=>name.toLowerCase()).sort(),['river','tara.studio'])
  assert.equal((await api(feed)).clips.length,0)
  await Promise.all(stored.map(username=>api(blocks,{username,blocked:false})))
  assert.deepEqual(await api(blocks),[])
  console.log('Storage, concurrent changes, username normalization, invalid input and origin checks passed')
}

async function check(engine,saved) {
  const browser = await engine.launch({headless:true})
  const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  context.setDefaultTimeout(14000)
  await context.addCookies([{name:'inkrail_session',value:headers.cookie.split('=')[1],url:origin}])
  await context.addInitScript(()=>localStorage.setItem('inkrail:show-adult-content','true'))
  const page = await context.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  page.on('response',response=>{if(response.status()>=500)errors.push(response.url()+' '+response.status())})
  const button=name=>page.getByRole('button',{name,exact:true})
  const dialog=page.getByRole('dialog')
  const active=id=>page.locator('[data-active-clip="sample'+id+'"]').waitFor()
  const tile=id=>page.locator('.explore:visible .tile[data-id="sample'+id+'"]')
  const playing=()=>page.waitForFunction(()=>{
    const video = document.querySelector('.reel-slide[aria-hidden=false] video')
    return video && !video.paused && video.currentTime>.08
  })
  const shot=async name=>{
    if (process.env.REEL_SHOTS) await page.screenshot({path:join(process.env.REEL_SHOTS,engine.name()+'-'+name+'.png'),animations:'disabled'})
  }
  const controls=async()=>{
    const measurements=await page.locator('.reel-actions > .icon, .reel-controls > .icon, .reel-tools > .icon').evaluateAll(items=>items.map(el=>{
      const rect=el.getBoundingClientRect()
      const top=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)
      return [el.getAttribute('aria-label'),rect.left>=-.5 && rect.right<=innerWidth+.5 && rect.top>=-.5 && rect.bottom<=innerHeight+.5 && !!top && el.contains(top)]
    }))
    assert.ok(measurements.every(item=>item[1]),JSON.stringify(measurements))
  }
  try {
    // Warm both search caches before the block.
    assert.equal((await api(search)).sources.length,3)
    assert.equal((await api(creators)).items.length,2)
    await page.goto(origin+'/sources/reeldemo/explore',{waitUntil:'domcontentloaded'})
    await tile(0).click()
    await active(0)
    await playing()
    await button('Block @river').click()
    await dialog.getByText('@river',{exact:true}).waitFor()
    await page.waitForFunction(()=>document.querySelector('video').paused)
    await shot('block-confirm')
    await button('Cancel').click()
    await playing()
    assert.deepEqual(await api(blocks),[])
    await button('Block @river').click()
    await button('Block user').click()
    await active(2)
    await playing()
    assert.equal(await page.locator('.reel-slide[aria-label*="river" i]').count(),0)
    assert.deepEqual(await api(blocks),['river'])
    for(const query of ['', '?page=2','?mode=tags&q=Travel','?mode=niche&order=new&q=trips','?mode=search&q=Travel']){
      const response=await api(feed+query)
      assert.ok(response.clips.length && response.clips.every(c=>c.username==='Tara.Studio'))
    }
    assert.equal((await api(feed+'?mode=clip&q=sample0')).clips.length,0)
    assert.equal((await api(feed+'?mode=creator&q=River&order=latest')).hasNext,false)
    assert.deepEqual((await api(creators)).items.map(item=>item.key),['Tara.Studio'])
    assert.deepEqual((await api(search)).sources.map(h=>h.titleOriginal),['@Tara.Studio'])
    const kept=await api('reels/'+saved.slug)
    assert.ok(kept.clips[0].id==='sample0' && kept.clips[0].local.saved)
    console.log(engine.name(),'block with advance, cached search, creator, tags, niche, direct clip and saved collection passed')
    await button('Explore grid').click()
    await tile(2).waitFor()
    assert.equal(await tile(0).count(),0)
    await page.reload({waitUntil:'domcontentloaded'})
    await tile(2).waitFor()
    assert.equal(await tile(0).count(),0)
    await button('Blocked users').click()
    await button('Unblock @river').waitFor()
    await shot('blocked')
    await button('Unblock @river').click()
    await dialog.getByText('No blocked users').waitFor()
    await tile(0).waitFor()
    const other = engine===chromium ? await context.newPage() : undefined
    if (other) {
      await other.goto(origin+'/sources/reeldemo/explore',{waitUntil:'domcontentloaded'})
      await other.locator('.tile[data-id="sample2"]').waitFor()
      await page.bringToFront()
    }
    await dialog.getByLabel('Username to block').fill('@TARA.studio')
    await dialog.getByRole('button',{name:'Block',exact:true}).click()
    await button('Unblock @TARA.studio').waitFor()
    await tile(2).waitFor({state:'detached'})
    if (other) await other.locator('.tile[data-id="sample2"]').waitFor({state:'detached'})
    await button('Unblock @TARA.studio').click()
    await tile(2).waitFor()
    if (other) {
      await other.locator('.tile[data-id="sample2"]').waitFor()
      await other.close()
      console.log('Existing Explore tab also updated on block and unblock')
    }
    await button('Close dialog').click()
    assert.equal((await api(search)).sources.length,3)
    await page.goto(origin+'/'+feed+'?mode=creator&q=River',{waitUntil:'domcontentloaded'})
    await active(0)
    await button('Block @river').click()
    await button('Block user').click()
    await page.getByText('You blocked @River').waitFor()
    await button('Unblock user').click()
    await dialog.getByRole('button',{name:'Unblock user',exact:true}).click()
    await active(0)
    console.log(engine.name(),'reload persistence, manual entry, unblock and single-creator recovery passed')

    await page.goto(origin+'/sources/reeldemo/explore',{waitUntil:'domcontentloaded'})
    await tile(2).click()
    await active(2)
    await playing()
    const flip=button('Auto Flip')
    const expectFlip=async (enabled,rotated)=>{
      await page.getByRole('button',{name:'Auto Flip',exact:true,pressed:enabled}).waitFor()
      await page.locator(rotated ? '.reel-viewer.is-turned' : '.reel-viewer:not(.is-turned)').waitFor()
      const upright=await page.locator('.reel-slide[aria-hidden=false] video').evaluate(el=>getComputedStyle(el).transform==='none')
      assert.equal(upright,!rotated)
    }
    await expectFlip(false,false)
    await controls()
    const overlay=()=>page.locator('.reel-ui, .reel-top, .reel-actions, .reel-info, .reel-description, .reel-tags, .reel-controls, .reel-scrub').evaluateAll(items=>items.map(el=>{
      const {x,y,width,height}=el.getBoundingClientRect()
      return [el.className,getComputedStyle(el).transform,...[x,y,width,height].map(Math.round)]
    }))
    const portrait=await overlay()
    assert.equal(portrait.length,8)
    const video=page.locator('.reel-slide[aria-hidden=false] video')
    const aligned=index=>page.waitForFunction(i=>{
      const track=document.querySelector('.reel-track')
      return track && Math.abs(track.scrollTop - i*track.clientHeight) < 1
    },index)
    await button('Fullscreen').click()
    await button('Exit fullscreen').waitFor()
    await expectFlip(false,false)
    await flip.tap()
    await expectFlip(true,true)
    assert.deepEqual(await overlay(),portrait)
    await shot('wide-turned')
    const bounds = await video.boundingBox()
    assert.ok(bounds && Math.abs(bounds.width - 390) < 1 && Math.abs(bounds.height - 844) < 1, JSON.stringify(bounds))
    assert.ok(await video.evaluate(el=>{
      const m=new DOMMatrix(getComputedStyle(el).transform)
      return Math.abs(m.b-1)<.001 && Math.abs(m.c+1)<.001 && el.videoWidth>el.videoHeight
    }))
    await controls()
    await button('Pause').click()
    await page.getByRole('slider').fill('3')
    await page.waitForFunction(()=>Math.abs(document.querySelector('.reel-slide[aria-hidden=false] video').currentTime-3)<.15)
    await flip.click()
    await expectFlip(false,false)
    assert.deepEqual(await overlay(),portrait)
    await flip.click()
    await expectFlip(true,true)
    assert.ok(await video.evaluate(el=>el.paused && Math.abs(el.currentTime-3)<.15))
    assert.deepEqual(await overlay(),portrait)
    await button('Play').click()
    await playing()
    await page.touchscreen.tap(226,370)
    await page.locator('.is-turned.is-clean').waitFor()
    await page.touchscreen.tap(226,370)
    await button('Pause').waitFor()
    if (engine===chromium) {
      const cdp=await page.context().newCDPSession(page)
      const swipe=(type,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:y?[{x:174,y,id:1}]:[]})
      await swipe('touchStart',590)
      for(let y=565;y>=105;y-=25)await swipe('touchMove',y)
      await swipe('touchEnd')
    } else await page.keyboard.press('ArrowDown')
    await active(3)
    await aligned(3)
    await playing()
    await page.locator('.reel-viewer:not(.is-turned)').waitFor()
    assert.ok(await video.evaluate(el=>getComputedStyle(el).transform==='none' && el.videoWidth<el.videoHeight))
    await button('Exit fullscreen').waitFor()
    await expectFlip(true,false)
    await shot('next-upright')
    await page.keyboard.press('r')
    await expectFlip(false,false)
    await flip.tap()
    await expectFlip(true,false)
    await page.keyboard.press('ArrowUp')
    await active(2)
    await page.locator('.is-turned').waitFor()
    const session=engine===chromium ? await page.context().newCDPSession(page) : null
    const resize=(width,height)=>session
      ? session.send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1})
      : page.setViewportSize({width,height})
    await aligned(2)
    await resize(844,390)
    await page.waitForFunction(()=>innerWidth>innerHeight && !document.querySelector('.is-turned'))
    await expectFlip(true,false)
    await aligned(2)
    await active(2)
    await playing()
    await controls()
    await shot('wide-natural')
    await resize(390,844)
    await page.locator('.is-turned').waitFor()
    await aligned(2)
    await active(2)
    await button('Exit fullscreen').click()
    await button('Fullscreen').waitFor()
    await expectFlip(true,true)
    await button('Explore grid').click()
    await tile(7).click()
    await active(7)
    await playing()
    assert.ok(await video.evaluate(el=>el.videoWidth===el.videoHeight))
    await expectFlip(true,false)
    await button('Explore grid').click()
    await tile(11).click()
    await active(11)
    await playing()
    await expectFlip(true,false)
    await page.goto(origin+'/'+feed+'?mode=clip&q=sample5',{waitUntil:'domcontentloaded'})
    await active(5)
    await playing()
    await expectFlip(true,true)
    await page.reload({waitUntil:'domcontentloaded'})
    await playing()
    await expectFlip(true,true)
    await flip.click()
    await expectFlip(false,false)
    await page.reload({waitUntil:'domcontentloaded'})
    await playing()
    await expectFlip(false,false)
    assert.deepEqual(errors,[])
    console.log(engine.name(),'Auto Flip on/off, reload, fullscreen, seek, upright controls, swipe, portrait, square, landscape and decoded ratio passed')
  } catch(error) {
    await shot('blocks-error')
    console.log('page',page.url(),errors,await page.locator('.reel-viewer').getAttribute('data-active-clip').catch(()=>null))
    throw error
  } finally {await browser.close()}
}
try {
  await checkStorage()
  const library=await api('libraries',{name:'Keep',isPrivate:true})
  const saved=await api(feed+'/save',{id:'sample0',download:false,libraryId:library.id})
  for(const engine of [chromium,webkit]) await check(engine,saved)
} finally { await ctx.close() }
