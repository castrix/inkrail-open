// Runs the real client on an isolated local build. API writes are intercepted.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4023)
const rows = [
  {id:'alpha', name:'Atlas Books', icon:'A', host:'atlas.example', enabled:true, running:true},
  {id:'beta', name:'Paper House', icon:'P', host:'paper.example', enabled:true, running:true},
  {id:'archivebooks', name:'Archive Books · Paper Archive Collection', icon:'AB', host:'archive.example', enabled:false, running:false}
]
const novel = { titleOriginal:'The Glass Orchard', sourceSite:'beta', mediaType:'NOVEL', slug:'orchard' }
const time = new Date().toISOString()
const attention = { id:'verify', status:'WAITING_FOR_ACCESS', type:'SCRAPE_CHAPTERS', novel, progress:7, total:12, createdAt:time, canResume:true }
const defaults = { novel:1, manga:1, torrent:1, archive:1, translation:2, image:0 }
const zero = Object.fromEntries(Object.keys(defaults).map(k=>[k,0]))
const dynamic = ['novel','manga','torrent','archive']
const live = {...zero, translation:2, manga:1}
const snapshot = { enabled:Object.keys(defaults), managed:true, defaults, desired:defaults, dynamic, target:live, live, busy:zero, starting:zero, draining:zero, warning:'',
  budget:{cpuPercent:28, threads:16, freeMiB:6144,totalMiB:16220,largestWorkerMiB:300, limit:16,estimated:9, reservedMiB:2048,perWorkerMiB:512,memorySlots:8,warmSlots:19} }

for (const engine of [webkit, chromium]) test(engine.name() + ' manages source sessions and resumes only the chosen queue', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({ viewport:{width:402,height:874}, hasTouch:true,isMobile:true, serviceWorkers:'block' })
    p.setDefaultTimeout(8000)
    const errors = [], writes = []
    p.on('pageerror', e => errors.push(e.message))
    const shot = async name => {
      if (process.env.INKRAIL_SHOTS && engine === webkit) await p.screenshot({path:process.env.INKRAIL_SHOTS+'-'+name+'.png',animations:'disabled'})
    }
    let owner = true, local = true, remoteEnabled = false, failed = true, resumed = false
    const sessions = { alpha:'CLOSED', beta:'VERIFICATION_REQUIRED' }
    const lastReady = {}
    let waiting = 2, failHistory = false, logs = 0
    let workers = snapshot, busy = {...zero, manga:1, translation:1}
    await p.route('**/api/**',async r=>{
      const req = r.request(), url = new URL(req.url()), path = url.pathname
      const reply = async (json, wait=0, status=200) => {
        if (wait) await new Promise(res => setTimeout(res,wait))
        return r.fulfill({json,status}).catch(()=>{})
      }
      if (req.method() !== 'GET') {
        const body = req.postData() ? req.postDataJSON() : null
        writes.push([path,body])
        if (path === '/api/sources/beta/resolve') {
          if (!body.url.startsWith('https://paper.example/')) return reply({statusMessage:'Paste a book link from this source.'},100,400)
          return reply({id:'orchard'},100)
        }
        if (path === '/api/jobs/resume-all') {
          if (failed) { failed = false; return reply({statusMessage:'Please try again.'},300,409) }
          resumed = true
          return reply({resumed:31,skipped:1},300)
        }
        if (path === '/api/browser/sessions') remoteEnabled = body.remoteEnabled
        if (path === '/api/sources/beta/resume') {
          waiting = 0
          return reply({resumed:2,skipped:0},140)
        }
        if (path.endsWith('/browser')) sessions[path.split('/')[3]] = body.action === 'open' ? 'READY' : 'CLOSED'
        else return reply({ok:true},120)
      }
      if (path === '/api/browser/sessions') return reply({sources:rows.map(r => ({...r,waiting:r.id==='beta'?waiting:0})), owner, local, remoteEnabled, canControl:owner && (local || remoteEnabled), managed:false},175)
      if (path.endsWith('/browser')) {
        const id = path.split('/')[3]
        if (sessions[id]==='READY') lastReady[id]=Date.now()
        return reply({status:sessions[id],canClose:id === 'alpha',checkedAt:Date.now(),lastReadyAt:lastReady[id] || null},120)
      }
      if (path === '/api/sources') return reply([{...rows[1], mediaType:'NOVEL', language:'en',capabilities:['resolve','browser','browse'], version:'1.0.0'}])
      if (path === '/api/sources/beta/browse') {
        if (url.searchParams.get('query')?.includes('://')) errors.push('Pasted URL sent as a search')
        return reply({results:[],hasNext:false})
      }
      if (path === '/api/sources/beta/books/orchard') return reply({data:{code:'WAITING_FOR_ACCESS'}, statusCode:409},100,409)
      if (path === '/api/jobs/partial/logs') {
        logs++
        const current = {number:2, status:'PARTIAL', progress:7, total:12, started:time, updated:time, message:'One chapter failed.'}
        const previous = [{ ...current, number:1, status:'RATE_LIMITED', message:'Chapter 5 · Source returned HTTP 429 (too many requests). Cooldown until 15 Dec, 10:10:16 WIB.' }]
        return reply({created:time,source:'Paper House',pacing:false,current,previous,items:[{label:'Chapter 8',message:'Chapter text unavailable.'}]},380)
      }
      if (path === '/api/jobs/workers') return reply({...workers,busy})
      if (path === '/api/jobs/active') return reply({total:resumed?0:1,items:resumed?[]:[attention], counts:zero})
      if (path === '/api/jobs') {
        const asOf = Date.now(), finishAt = asOf + 285_000
        const estimate = { asOf, finishAt, timed:1, measuring:0, blocked:resumed?1:32 }
        const category = url.searchParams.get('category')
        const disabled = {...attention, id:'disabled',status:'PAUSED', canResume:false, novel:{...novel, titleOriginal:'A Map of Mirrors'}, error:'Source disabled.'}
        const items = category === 'novel' ? (resumed ? [disabled] : [attention, {...attention,id:'partial',status:'PARTIAL',novel:{...novel,titleOriginal:'The Midnight Train'}},disabled]) : []
        if (category === 'translation' && busy.translation) {
          items.push({...attention,id:'running',estimate:{basis:'history',finishAt},type:'TRANSLATE_CHAPTER',status:'RUNNING',isWorking:true,canResume:false})
        }
        const page = Number(url.searchParams.get('historyPage') || 1)
        const total = category === 'novel' && resumed ? 11 : 0
        if (total && failHistory) return reply({statusMessage:'Queue unavailable.'},160,503)
        for (let i=(page-1)*5; i<Math.min(page*5,total); i++) {
          const status = ['COMPLETED_WITH_SKIPS','UNAVAILABLE','CANCELED'][i] || 'COMPLETED'
          const titleOriginal = ['The Glass Orchard','The Midnight Train','Horizon','A Long Journey Home','The Last Mountain'][i] || 'Novel '+(i+1)
          items.push({...attention, novel:{...novel, titleOriginal},id:'history-'+i,status,
            progress:[10,0,1][i] ?? 12,total:i===1 ? 1 : 12,completedAt:time,canResume:false})
        }
        const count = category === 'novel' ? (resumed?1:32):0
        const queueTotal = count + (busy[category] || 0)
        return reply({category,estimate,counts:{...busy,novel:resumed?1:32}, total:queueTotal+total, items, queueTotal,
          history:{page, pageSize:5, pageCount:Math.max(1,Math.ceil(total/5)),total},
          hasMore:count>25, attention:count, resumable:Math.max(0,count-1)},180)
      }
      if (path === '/api/extensions') return reply({installed:[{manifest:{...rows[1], version:'1.0.0',capabilities:['browser'], settings:[]},publisher:'ab'.repeat(32),configuredKeys:[],settings:{},enabled:true}]})
      if (path.endsWith('/worker-count')) return reply(0)
      if (path.endsWith('/features')) return reply({translation:true})
      return reply({})
    })
    await p.goto(origin + '/login')
    await p.waitForFunction(()=>document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router)
    const go = path => p.evaluate(url=>document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push(url),path)
    const button = name => p.getByRole('button',{name,exact:true})
    const fit = async () => {
      for (const width of [320,375,390,430,640,1280,402]) {
        await p.setViewportSize({width,height:874})
        await p.waitForTimeout(60)
        const overflow = await p.evaluate(() => Math.max(document.documentElement.scrollWidth-innerWidth,
          ...[...document.querySelectorAll('.session-row,.session-controls,.queue-heading,.history-header,.history-pager,.history-row,.worker-range,.worker-range label,.worker-range span,.range-control,.job-time,.queue-time')].map(el=>el.scrollWidth-el.clientWidth)))
        assert.ok(overflow<=1, 'overflow at '+width+'px: '+overflow)
        const wrapped = await p.locator('.worker-range label').evaluateAll(names=>names.filter(el=>el.clientHeight>parseFloat(getComputedStyle(el).lineHeight)+1).map(el=>el.textContent))
        assert.deepEqual(wrapped,[],'worker labels at '+width+'px')
      }
    }
    await go('/admin')
    await p.getByRole('link',{name:'Browser sessions'}).waitFor()
    assert.equal(await p.getByText(/TWKAN/i).count(),0)
    await p.getByText('2 active · 1 idle',{exact:true}).waitFor()
    const slider = p.getByRole('slider',{name:'Translation'})
    const activity = p.locator('#worker-activity-translation')
    assert.equal(await activity.innerText(),'1 active')
    assert.equal(await p.locator('#worker-activity-novel').innerText(),'0 active')
    assert.equal(await p.locator('#worker-activity-image').innerText(),'0 active')
    assert.equal(await p.locator('.worker-activity.active').count(),2)
    assert.match(await slider.getAttribute('aria-describedby'),/worker-activity-translation/)
    assert.equal(await slider.inputValue(),'2')
    await p.locator('.job-time').getByText(/WIB/).waitFor()
    const countdown = p.locator('.job-time .timing')
    const initial = await countdown.innerText()
    assert.match(initial,/^~4m \d+s left$/)
    await p.waitForFunction(text=>document.querySelector('.job-time .timing')?.textContent!==text,initial,{timeout:2900})
    assert.match(await p.locator('.queue-time').innerText(),/32 on hold/)
    await p.locator('.workspace-queue').evaluate(el=>el.scrollIntoView({block:'start'}))
    await shot('queue-eta')
    await p.evaluate(()=>scrollTo(0,0))
    await fit()
    await shot('workers-active')
    const manga = p.getByRole('slider',{name:'Manga',exact:true})
    const autoManga = p.getByRole('switch',{name:'Dynamic Manga'})
    assert.equal(await p.getByRole('switch',{name:/Dynamic /}).count(),4)
    assert.equal(await autoManga.getAttribute('aria-checked'),'true')
    assert.equal(await manga.inputValue(),'12')
    assert.equal(await manga.isDisabled(),true)
    assert.equal(await slider.isDisabled(),false)
    assert.equal(await slider.getAttribute('max'),'16')
    assert.equal(await p.locator('.worker-group.agents input').count(),2)
    await autoManga.tap()
    assert.equal(await manga.isDisabled(),false)
    assert.equal(await manga.inputValue(),'1')
    await manga.press('End')
    assert.equal(await manga.inputValue(),'16')
    assert.equal(await slider.getAttribute('max'),'16')
    await autoManga.tap()
    assert.equal(await manga.inputValue(),'12')
    assert.equal(await manga.isDisabled(),true)
    await autoManga.tap()
    assert.equal(await manga.inputValue(),'16')
    await button('Undo').tap()
    assert.equal(await manga.isDisabled(),true)
    await slider.press('ArrowRight')
    assert.equal(await slider.inputValue(),'3')
    assert.equal(await activity.innerText(),'1 active','allocated slots and busy workers are independent')
    busy = zero
    await p.getByText('0 active · 3 idle',{exact:true}).waitFor()
    assert.equal(await activity.innerText(),'0 active')
    assert.equal(await slider.inputValue(),'3','activity refresh preserves an unsaved slider setting')
    await button('Undo').tap()
    assert.equal(await slider.inputValue(),'2')
    const art = {...zero,image:16}
    workers = {...snapshot,desired:art,live:art,target:art}
    busy = {...zero,image:14}
    await p.getByText('14 active · 2 idle',{exact:true}).waitFor()
    assert.equal(await p.locator('#worker-image').inputValue(),'16')
    assert.equal(await p.locator('#worker-activity-image').innerText(),'14 active')
    await fit()
    workers = snapshot
    busy = zero
    await p.locator('.job-tabs button',{hasText:'Novel downloads'}).tap()
    await button('Resume all').waitFor()
    assert.equal(await button('Resume').count(),2)
    assert.equal(await p.getByRole('link',{name:'Check source'}).count(),1)
    await fit()
    await p.locator('.workspace-queue').evaluate(el=>el.scrollIntoView({block:'start'}))
    await p.waitForTimeout(350)
    await shot('workspace')
    assert.equal(logs,0)
    await p.locator('.queue-row',{hasText:'The Midnight Train'}).getByRole('button',{name:'Logs'}).tap()
    const logDialog = p.getByRole('dialog',{name:'Job logs'})
    await logDialog.getByText('Loading job logs').or(logDialog.locator('[aria-label="Loading job logs"]')).first().waitFor()
    await logDialog.getByText(/HTTP 429/).waitFor()
    assert.equal(logs,1)
    assert.ok((await logDialog.innerText()).includes('Chapter 8'))
    assert.ok((await logDialog.innerText()).includes('Attempt 2'))
    assert.equal(await logDialog.getByRole('link',{name:'Open download settings'}).getAttribute('href'),'/download-settings')
    await shot('job-log')
    await p.setViewportSize({width:320,height:690})
    assert.equal(await logDialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
    await p.setViewportSize({width:402,height:874})
    await button('Close dialog').tap()
    await logDialog.waitFor({state:'detached'})
    await p.getByRole('link',{name:'Browser sessions'}).tap()
    await p.waitForURL('**/settings?source=beta')
    await p.getByText('Verify on PC',{exact:true}).waitFor()
    await p.getByText('On demand',{exact:true}).waitFor()
    assert.equal(await p.locator('.session-panel article').first().getAttribute('aria-label'),'Paper House')
    await fit()
    await shot('sessions')
    assert.equal(await button('Resume waiting').isDisabled(),true)
    const remote = p.getByRole('switch',{name:'Remote browser control'})
    await remote.tap()
    await p.waitForFunction(()=>document.querySelector('input[aria-label="Remote browser control"]')?.checked)
    assert.equal(remoteEnabled,true)
    await button('Open browser').tap()
    await button('Close browser').waitFor()
    assert.equal(await p.getByText('Verify on PC',{exact:true}).count(),1)
    await button('Close browser').tap()
    await p.getByText('On demand',{exact:true}).waitFor()
    await p.getByText(/Last ready /).waitFor()
    assert.equal(await p.getByText('Closed',{exact:true}).count(),0)
    assert.deepEqual(writes,[
      ['/api/browser/sessions',{remoteEnabled:true}],['/api/sources/alpha/browser',{action:'open'}],['/api/sources/alpha/browser',{action:'close'}]
    ])
    sessions.beta='READY'
    local=false
    remoteEnabled=false
    await p.locator('.session-heading button').tap()
    await p.getByText(/You can close the window on the host PC/).waitFor()
    assert.equal(await button('Open browser').count(),0)
    assert.equal(await remote.count(),0)
    await shot('sessions-remote')
    owner=false
    await p.locator('.session-heading button').tap()
    await p.getByText('Owner sign-in',{exact:true}).waitFor()
    assert.equal(await button('Check status').count(),0)
    owner=true
    await go('/extension-settings?source=beta')
    await p.getByRole('link',{name:'Browser sessions'}).waitFor()
    assert.equal(await p.getByRole('link',{name:'Browser sessions'}).getAttribute('href'),'/settings?source=beta')
    await p.getByRole('heading',{name:'Browser session',exact:true}).waitFor()
    await p.getByText('Ready',{exact:true}).first().waitFor()
    assert.equal(await p.locator('.session-panel article').count(),1)
    await button('Check status').waitFor()
    sessions.beta='CLOSED'
    await button('Check status').tap()
    await p.getByText('On demand',{exact:true}).waitFor()
    await p.getByText(/Last ready /).waitFor()
    assert.equal(await p.getByText('Closed',{exact:true}).count(),0)
    await fit()
    await shot('source-session')
    await button('Resume waiting').tap()
    await p.getByText(/Resumed 2 downloads/).waitFor()
    assert.deepEqual(writes[3],['/api/sources/beta/resume',null])
    await p.getByRole('link',{name:'Browser sessions'}).tap()
    await p.getByRole('heading',{name:'Browser sessions',exact:true}).waitFor()
    await p.locator('.session-panel article').first().getByText(/Last ready /).waitFor()
    assert.equal(await button('Resume waiting').count(),0)
    await go('/admin')
    await button('Resume all').waitFor()
    assert.equal(await p.locator('.job-tabs button',{hasText:'Novel downloads'}).getAttribute('aria-pressed'),'true')
    await button('Resume all').tap()
    assert.equal(await button('Resume all').isDisabled(),true)
    await p.getByText('Please try again.').waitFor()
    await button('Resume all').tap()
    await p.getByText('Resumed 31 jobs. 1 skipped.').waitFor()
    await button('Resume all').waitFor({state:'detached'})
    assert.equal(await p.getByRole('link',{name:'Check source'}).count(),1)
    await p.getByText('10 downloaded · 2 unavailable at the source',{exact:true}).waitFor()
    const novelCount = p.locator('.job-tabs button',{hasText:'Novel downloads'}).locator('span')
    assert.equal(await novelCount.innerText(),'1')
    const range = text => p.getByText(text,{exact:true}).waitFor()
    const entries = p.locator('.history-row')
    const pageInput = p.getByLabel('History page',{exact:true})
    await range('1–5 of 11')
    assert.equal(await entries.count(),5)
    assert.equal(await entries.first().locator('a').getAttribute('href'),'/novels/orchard')
    assert.equal(await button('First history page').isDisabled(),true)
    assert.equal(await button('Previous history page').isDisabled(),true)
    await p.getByText('0 downloaded · 1 unavailable at the source',{exact:true}).waitFor()
    assert.equal(await button('Resume').count(),0)
    await fit()
    await p.locator('.workspace-queue').evaluate(el=>el.scrollIntoView({block:'start'}))
    await p.waitForTimeout(300)
    await shot('history')
    const attentionRow = p.locator('.queue-row')
    const before = await attentionRow.boundingBox()
    const pager = p.locator('.history-pager')
    const pagerY = (await pager.boundingBox()).y
    await button('Next history page').tap()
    await p.getByText('Loading history',{exact:true}).waitFor()
    assert.equal(await novelCount.innerText(),'1')
    assert.equal(await attentionRow.count(),1)
    await range('6–10 of 11')
    assert.equal(await entries.count(),5)
    assert.equal(await entries.first().locator('a').innerText(),'Novel 6')
    assert.equal(await pageInput.inputValue(),'2')
    assert.equal(await attentionRow.evaluate(el=>el.offsetHeight),Math.round(before.height))
    await button('Refresh').tap()
    await p.waitForTimeout(350)
    assert.equal(await pageInput.inputValue(),'2')
    await button('Last history page').tap()
    await range('11 of 11')
    assert.equal(await entries.count(),1)
    assert.ok(Math.abs((await pager.boundingBox()).y-pagerY)<2,'short last page keeps the pager in place')
    assert.equal(await button('Next history page').isDisabled(),true)
    assert.equal(await button('Last history page').isDisabled(),true)
    await button('Previous history page').tap()
    await range('6–10 of 11')
    await button('First history page').tap()
    await range('1–5 of 11')
    await pageInput.fill('99')
    await pageInput.press('Enter')
    await range('11 of 11')
    assert.equal(await pageInput.inputValue(),'3')
    await pageInput.fill('abc')
    await pageInput.press('Enter')
    assert.equal(await pageInput.inputValue(),'3')
    failHistory = true
    await button('Previous history page').tap()
    await p.getByText(/Could not refresh the queue/).waitFor()
    assert.equal(await entries.count(),1)
    assert.equal(await attentionRow.count(),1)
    failHistory = false
    await button('Retry').tap()
    await range('6–10 of 11')
    assert.equal(await p.getByRole('link',{name:'Check source'}).count(),1)
    assert.equal(await novelCount.innerText(),'1')
    assert.deepEqual(writes.slice(4),[['/api/jobs/resume-all',{category:'novel'}],['/api/jobs/resume-all',{category:'novel'}]])
    await p.locator('.job-tabs button',{hasText:'Manga downloads'}).tap()
    assert.equal(await novelCount.innerText(),'1')
    await p.getByText('No jobs in this category yet.').waitFor()
    assert.equal(await p.getByText(/Resumed 31/).count(),0)
    assert.equal(await p.locator('.history-pager').count(),0)
    await p.locator('.job-tabs button',{hasText:'Novel downloads'}).tap()
    await range('1–5 of 11')
    await go('/sources/beta')
    const search = p.getByLabel('Search this source')
    await search.fill('Orchard')
    await p.getByText('No matching titles').waitFor()
    await search.fill('https://other.example/title')
    await button('Open').tap()
    await p.getByText('Paste a book link from this source.').waitFor()
    await search.fill('https://paper.example/novels/orchard')
    await p.waitForTimeout(450)
    assert.equal(writes.length,7)
    await button('Open').tap()
    await p.waitForURL('**/sources/beta/books/orchard')
    await p.getByText('Source verification needed',{exact:true}).waitFor()
    assert.equal(await p.getByRole('link',{name:'Browser sessions'}).getAttribute('href'),'/settings?source=beta')
    assert.equal(writes.length,8)
    await p.goBack()
    await search.waitFor()
    assert.equal(await search.inputValue(),'Orchard')
    await p.getByRole('link',{name:'Browser session for Paper House'}).tap()
    await p.waitForURL('**/settings?source=beta')
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})

for (const engine of [webkit,chromium]) test(engine.name()+' confirms scoped cancellation, handles stale selections and keeps Cancel distinct from Resume',async()=>{
  const browser=await engine.launch()
  try {
    const page=await browser.newPage({viewport:{width:402,height:874},hasTouch:true,isMobile:true,serviceWorkers:'block'})
    page.setDefaultTimeout(9000)
    const errors=[], mutations=[]
    page.on('pageerror',e=>errors.push(e.message))
    let stale=true, single=false, bulk=false, stop=false
    const row=(id,status,extra={})=>({...attention,id,status,canResume:['FAILED','PARTIAL'].includes(status),
      isWorking:status==='RUNNING',cancelKey:'row-'+id,...extra})
    const failed=()=>({count:157-Number(single),key:stale?'first':single?'current':'changed'})
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname
      const reply=(json,status=200)=>route.fulfill({json,status}).catch(()=>{})
      if(req.method()!=='GET'){
        mutations.push([path,req.postDataJSON()])
        if(path!=='/api/jobs/cancel')return reply({},500)
        const input=req.postDataJSON()
        if(input.group==='failed'&&stale){
          stale=false
          return reply({statusMessage:'The queue changed. Review the jobs and try again.'},409)
        }
        if(input.id==='failure')single=true
        if(input.id==='run')stop=true
        if(input.group==='failed')bulk=true
        return reply({canceled:input.group?156:stop?0:1,cancellationRequested:stop?1:0,paused:0})
      }
      if(path==='/api/jobs/workers')return reply(snapshot)
      if(path==='/api/jobs/active')return reply({items:[],counts:{...zero,novel:1},total:1})
      if(path==='/api/jobs'){
        const items=[row('run',stop?'CANCEL_REQUESTED':'RUNNING',stop?{cancelKey:null,isWorking:true}:{}),
          row('queued','PENDING'),row('other','PENDING'),row('partial','PARTIAL',{novel:{...novel,titleOriginal:'Silver Tide'}})]
        if(!single)items.push(row('failure','FAILED',{error:'Temporary error'}))
        if(!bulk)items.push(row('hidden','FAILED'))
        const count=bulk?0:failed().count
        return reply({category:'novel',items,counts:{...zero,novel:4+count},total:4+count,queueTotal:4+count,
          history:{page:1,pageSize:5,pageCount:1,total:0},attention:1+count,resumable:1+count,hasMore:!bulk,
          cancelGroups:{running:{count:stop?0:1,key:'active'},queued:{count:2,key:'queued'},failed:bulk?{count:0,key:'empty'}:failed()}})
      }
      if(path.endsWith('/features'))return reply({translation:false})
      return reply({})
    })
    await page.goto(origin+'/login')
    await page.waitForFunction(()=>document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router)
    await page.evaluate(()=>document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/admin'))
    const button=name=>page.getByRole('button',{name,exact:true})
    await button('Cancel failed').waitFor()
    const dialog=page.getByRole('dialog')
    for(const width of [320,375,402,430,700,1024]){
      await page.setViewportSize({width,height:874})
      await page.waitForTimeout(80)
      const sizes=await page.evaluate(()=>({
        overflow:Math.max(document.documentElement.scrollWidth-innerWidth,...[...document.querySelectorAll('.queue-row,.queue-heading,.queue-controls,.queue-bulk')].map(el=>el.scrollWidth-el.clientWidth)),
        min:Math.min(...[...document.querySelectorAll('.cancel-action')].map(el=>Math.min(el.offsetHeight,el.offsetWidth)))
      }))
      assert.ok(sizes.overflow<=1,'overflow at '+width+': '+sizes.overflow)
      assert.ok(sizes.min>=44,'tap size at '+width+': '+sizes.min)
    }
    await page.setViewportSize({width:402,height:874})
    await button('Cancel queued').tap()
    await dialog.getByText('2 queued jobs',{exact:true}).waitFor()
    await button('Go back').tap()
    await button('Cancel failed').tap()
    await dialog.getByText('157 failed jobs',{exact:true}).waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'detached'})
    assert.equal(mutations.length,0)
    await button('Cancel failed').tap()
    await button('Cancel 157 jobs').tap()
    await page.getByText('The queue changed. Review the jobs and try again.').waitFor()
    const rows=page.locator('.queue-row')
    await rows.filter({hasText:'Temporary error'}).getByRole('button',{name:'Cancel',exact:true}).tap()
    await dialog.getByText(novel.titleOriginal,{exact:true}).waitFor()
    await button('Cancel job').tap()
    await page.getByText('Canceled 1 job.').waitFor()
    await button('Cancel failed').tap()
    await button('Cancel 156 jobs').tap()
    await page.getByText('Canceled 156 jobs.').waitFor()
    await button('Cancel failed').waitFor({state:'detached'})
    await page.getByText('Silver Tide',{exact:true}).waitFor()
    await rows.first().getByRole('button',{name:'Cancel',exact:true}).tap()
    await dialog.getByText(/safe point/).waitFor()
    await button('Cancel job').tap()
    await rows.first().getByText('Stopping…',{exact:true}).waitFor()
    assert.equal(await rows.first().getByRole('button').count(),0)
    assert.deepEqual(mutations,[
      ['/api/jobs/cancel',{category:'novel',key:'first',group:'failed'}],
      ['/api/jobs/cancel',{category:'novel',key:'row-failure',id:'failure'}],
      ['/api/jobs/cancel',{category:'novel',key:'current',group:'failed'}],
      ['/api/jobs/cancel',{category:'novel',key:'row-run',id:'run'}]
    ])
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
})
