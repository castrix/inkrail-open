import test from 'node:test'
import assert from 'node:assert/strict'
import { webkit,chromium } from 'playwright'

const origin='http://127.0.0.1:'+(process.env.INKRAIL_TEST_PORT || 4023)

for (const engine of [webkit,chromium]) test(engine.name()+' registers a discovered or offline port, starts explicitly, and removes only the entry',async()=>{
  const browser=await engine.launch()
  try {
    const page=await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    page.setDefaultTimeout(7000)
    const errors=[],writes=[]
    page.on('pageerror',err=>errors.push(err.message))
    let owner=false, saved, launched=false, second
    const row=(name,port,extra={})=>({name,port,id:null,icon:name[0],protocol:'http',path:'/',scope:'network',addresses:['0.0.0.0'],
      kind:'found',canStart:false,running:true,status:200,...extra})
    const preset=(name,port,extra={})=>row(name,port,{id:'p'+port,kind:'preset',canStart:true,...extra})
    const off={running:false,addresses:[],scope:null,status:0}
    const base=[
      preset('Media room',8096),preset('Study notes',3100,off),preset('Paper library',8080,off),preset('Book archive',8425,off),
      row('Reading circle',4321,{path:'/rooms',protocol:'https'}),row('Project notes',3001,{scope:'local',addresses:['127.0.0.1']}),
      row('This is an unusually long display name for a media library with a large port',61234),
      row('Port 9234',9234,{protocol:'tcp',status:0,icon:''})
    ]
    await page.route('**/api/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname
      const reply=(json,status=200)=>route.fulfill({json,status}).catch(()=>{})
      if (req.method()!=='GET') {
        const data=req.postDataJSON()
        writes.push(path)
        if (path==='/api/auth/login') { owner=true; return reply({ok:true}) }
        if (path==='/api/apps/registry') {
          if (data.action==='remove') {
            assert.equal(data.id,saved?.id)
            saved=null
            return reply({id:data.id})
          }
          const entry={...data,id:data.id || 's'+data.port,revision:String(writes.length)}
          if (data.port===4321) saved=entry
          else second=entry
          return reply({id:entry.id})
        }
        if (path==='/api/apps/s8192/action') { launched=true; return reply({ok:true}) }
        errors.push(path)
        return reply({},400)
      }
      if (path==='/api/apps') {
        const apps=base.map(app=>app.port===4321 && saved ? {...app,kind:'saved',id:saved.id,name:saved.name} : app)
        if (second) apps.unshift(row(second.name,second.port,{kind:'saved',id:second.id,canStart:true,...(launched?{}:off)}))
        return reply({owner,checkedAt:Date.now(),scanned:true,scanError:false,apps})
      }
      if (path==='/api/apps/s4321') return reply(saved)
      return reply({})
    })
    const shot=async name=>{
      if (process.env.INKRAIL_SHOTS && engine===webkit) await page.screenshot({path:process.env.INKRAIL_SHOTS+'-apps-'+name+'.png',animations:'disabled'})
    }
    const button=name=>page.getByRole('button',{name,exact:true})
    const dialog=name=>page.getByRole('dialog',{name,exact:true})
    async function fit(){
      for(const width of [320,375,430,820,1160,402]){
        await page.setViewportSize({width,height:874})
        await page.waitForTimeout(55)
        const extra=await page.evaluate(()=>Math.max(document.documentElement.scrollWidth-innerWidth,
          ...[...document.querySelectorAll('.app-row,.app-actions,.app-search,.app-tabs,.app-top,dialog,fieldset,.app-fields')].map(el=>el.scrollWidth-el.clientWidth)))
        assert.ok(extra<=1,width+'px overflowed by '+extra)
      }
    }
    await page.goto(origin+'/login')
    await page.waitForFunction(()=>document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router)
    await page.evaluate(()=>document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/apps'))
    await button('Start Paper library').waitFor()
    assert.equal(await page.getByRole('link',{name:'Open Media room'}).getAttribute('href'),'http://127.0.0.1:8096/')
    await fit()
    await shot('saved')
    await button(/Discovered/).tap()
    await button('Register port 4321').waitFor()
    await fit()
    await shot('found')
    await button('Network').tap()
    assert.equal(await button('Register port 3001').count(),0)
    await button('Web').tap()
    assert.equal(await button('Register port 9234').count(),0)
    await page.getByLabel('Search apps or ports').fill('4321')
    assert.equal(await page.locator('article.app-row').count(),1)
    await button('Register port 4321').tap()
    await dialog('Unlock Apps').getByLabel('Owner password').fill('fixture')
    await button('Unlock').tap()
    const add=dialog('Add app')
    assert.equal(await add.getByLabel('Name',{exact:true}).inputValue(),'Reading circle')
    assert.equal(await add.getByLabel('Port',{exact:true}).inputValue(),'4321')
    assert.equal(await button('HTTPS').getAttribute('aria-pressed'),'true')
    assert.equal(await add.getByLabel('Web path').inputValue(),'/rooms')
    await fit()
    await shot('add')
    await button('Save app').tap()
    await button('Edit Reading circle').waitFor()
    assert.deepEqual(writes,['/api/auth/login','/api/apps/registry'])
    await button('Edit Reading circle').tap()
    await dialog('Edit app').getByLabel('Name',{exact:true}).fill('Book club')
    await button('Save changes').tap()
    await button('Edit Book club').tap()
    await button('Remove app').tap()
    await dialog('Remove app?').getByText(/leaves its files/).waitFor()
    await button('Remove').tap()
    await dialog('Remove app?').waitFor({state:'detached'})
    await button(/Discovered/).tap()
    await button('Register port 4321').waitFor()
    await button('Add app').tap()
    await add.getByLabel('Name',{exact:true}).fill('Workbench')
    await add.getByLabel('Port',{exact:true}).fill('8096')
    assert.equal(await button('Save app').isDisabled(),true)
    await add.getByLabel('Port',{exact:true}).fill('8192')
    await add.getByLabel(/Startup file/).fill('C:\\Apps\\Tools\\run.cmd')
    assert.equal(await button('Save app').isDisabled(),true)
    await add.getByLabel('Confirm owner password').fill('fixture')
    await fit()
    await shot('launcher')
    await button('Save app').tap()
    await button('Start Workbench').waitFor()
    assert.equal(launched,false)
    await button('Start Workbench').tap()
    await page.getByRole('link',{name:'Open Workbench'}).waitFor()
    assert.equal(launched,true)
    assert.equal(writes.filter(p=>p.endsWith('/action')).length,1)
    await shot('started')
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
})
