// INKRAIL_TEST_BUILD can point at a separate production build. This never
// changes settings on a running instance or calls a real model.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { webkit, chromium } from 'playwright'

test('AI agent settings in a production build', async t => {
  const dir = await mkdtemp(join(tmpdir(),'inkrail-ai-ui-'))
  let host, log = ''
  t.after(async () => {
    if (host && host.exitCode === null && !host.signalCode) {
      const stopped = once(host,'exit')
      host.kill()
      await stopped
    }
    await rm(dir, { recursive:true, force:true, maxRetries:4, retryDelay:200 })
  })
  const socket = createServer().listen(0,'127.0.0.1')
  await once(socket,'listening')
  const port = String(socket.address().port)
  socket.close()
  const origin = 'http://127.0.0.1:' + port
  const env = {
    ...process.env, HOST:'127.0.0.1', PORT:port, NITRO_HOST:'127.0.0.1', NITRO_PORT:port,
    DATA_DIR:dir, DATABASE_URL:'file:'+join(dir,'ui.db').replaceAll('\\','/'),
    NUXT_AUTH_BYPASS:'true', AUTH_BYPASS:'true', OWNER_SESSION_SECRET:randomUUID(), OWNER_PASSWORD:randomUUID(),
    INKRAIL_AI_TEST:randomUUID(), INKRAIL_AI_SECRET:randomUUID(), CODEX_EXECUTABLE:join(dir,'no-such-cli'),
    INKRAIL_AGY_PATH:resolve('tests/fixtures/agent-cli.mjs'), INKRAIL_ORI_PATH:resolve('tests/fixtures/agent-cli.mjs'),
    INKRAIL_GEMINI_CLI_PATH:join(dir,'no-such-cli'),
    INKRAIL_DISABLE_BACKGROUND_JOBS:'true', INKRAIL_DOWNLOAD_WORKERS_ONLY:'false', INKRAIL_ENABLE_TRANSLATION:'true'
  }
  await writeFile(join(dir,'ui.db'),'')
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'], {env,windowsHide:true,stdio:'pipe'})
  host = spawn(process.execPath,['--import','./tests/fixtures/agent-api.mjs',resolve(process.env.INKRAIL_TEST_BUILD || '.output','server/index.mjs')],
    { env, windowsHide:true, stdio:['ignore','pipe','pipe'] })
  for (const stream of [host.stdout,host.stderr]) stream.on('data',bytes=>{log=(log+bytes).slice(-4000)})
  const api = origin + '/api/settings/ai-agents'
  const until = Date.now()+25_000
  let first
  while (host.exitCode===null && Date.now()<until) {
    first = await fetch(api).catch(()=>null)
    if (first) break
    await delay(180)
  }
  assert.equal(first?.status,200,log)
  assert.match(first.headers.get('cache-control'),/no-store/)
  const initial = await first.json()
  assert.equal(initial.providers.length,4)
  assert.equal(initial.providers.some(p=>p.connected),false)
  assert.equal((await fetch(api,{headers:{'x-forwarded-for':'127.0.0.1'}})).status,401)
  assert.equal((await fetch(api+'?usage=1',{headers:{'x-forwarded-for':'127.0.0.1'}})).status,401)
  const headers = {origin, 'content-type':'application/json','x-inkrail-agents':'1'}
  const post = (body,other={}) => fetch(api,{method:'POST',headers:{...headers,...other},body:JSON.stringify(body)})
  assert.equal((await post({action:'login'},{origin:'https://foreign.invalid'})).status,401)
  assert.equal((await post({action:'login'},{'x-inkrail-agents':''})).status,403)
  assert.equal((await post({action:'models',provider:'unknown'})).status,400)
  const logged = await fetch(origin+'/api/auth/login',{method:'POST',headers,body:JSON.stringify({password:env.OWNER_PASSWORD})})
  assert.equal(logged.status,200)
  const cookie=logged.headers.getSetCookie()[0].split(';')[0]
  assert.equal((await post({action:'login'},{cookie,origin:'https://foreign.invalid'})).status,403)
  const remote={'x-forwarded-for':'10.0.0.9',cookie}
  assert.equal((await fetch(api,{headers:remote})).status,200)
  assert.equal((await post({action:'models',provider:'gemini',key:env.INKRAIL_AI_TEST},remote)).status,403)
  for (const browserType of [webkit,chromium]) await t.test(browserType.name()+' connects, orders, tests, disables and removes providers',async () => {
    const browser = await browserType.launch()
    const mobile=browserType===webkit
    const page = await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1300,height:880},isMobile:mobile,hasTouch:mobile, serviceWorkers:'block'})
    const errors=[]
    const shot=async name=>{
      if (process.env.INKRAIL_SHOTS) await page.screenshot({path:process.env.INKRAIL_SHOTS+'-'+browserType.name()+'-'+name+'.png',animations:'disabled'})
    }
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(12000)
    const button=name=>page.getByRole('button',{name,exact:true})
    const link=name=>page.getByRole('link',{name,exact:true})
    const field=name=>['Text model','Reasoning effort','Character art'].includes(name) ? page.getByRole('combobox',{name,exact:true}) : page.getByLabel(name,{exact:true})
    const fit=()=>page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.agents-page,.provider,dialog[open],.wizard')].every(el=>el.scrollWidth<=el.clientWidth+1))
    const status=async()=> (await fetch(api)).json()
    const geometry=()=>page.evaluate(()=>Array.from(document.querySelectorAll('dialog[open],.wizard .steps,.wizard .steps li span,.wizard-footer,.wizard-footer .actions button:last-child'),element=>{
      const {x,y,width,height}=element.getBoundingClientRect()
      return [x,y,width,height].map(Math.round)
    }))
    try {
      await page.goto(origin+'/settings')
      await link('Translation settings').click()
      const consistent=page.getByRole('switch',{name:'Consistent identities'})
      await page.getByText('Source-based',{exact:true}).waitFor()
      assert.ok(await fit())
      await shot('translation')
      const language=page.getByRole('combobox',{name:'Target language'})
      const initial=await language.inputValue()
      assert.ok(!(await page.locator('.translations').innerText()).includes('Chinese text'))
      await language.selectOption('ja')
      await page.getByText('Source-based',{exact:true}).waitFor()
      await page.reload()
      await page.getByText('Source-based',{exact:true}).waitFor()
      assert.equal(await language.inputValue(),'ja')
      await language.selectOption(initial)
      await page.getByText('Source-based',{exact:true}).waitFor()
      await consistent.click()
      await page.getByText('Legacy',{exact:true}).waitFor()
      await page.reload()
      await page.getByText('Legacy',{exact:true}).waitFor()
      assert.equal(await consistent.getAttribute('aria-checked'),'false')
      await consistent.click()
      await page.getByText('Source-based',{exact:true}).waitFor()
      await page.goto(origin+'/settings')
      let releaseSettings
      const loadingSettings=new Promise(resolve=>{releaseSettings=resolve})
      const settingsUrl=/\/api\/settings\/ai-agents(?:\?.*)?$/
      const firstLoad=async route=>{await loadingSettings;await route.continue()}
      await page.route(settingsUrl,firstLoad)
      await link('AI agent settings').click()
      await page.locator('.placeholder').waitFor()
      const pageLayout=()=>page.locator('.routing,.section-heading,.providers,.provider').evaluateAll(nodes=>nodes.map(el=>{
        const {x,y,width,height}=el.getBoundingClientRect()
        return [x,y,width,height]
      }))
      const beforeLoad=await pageLayout()
      assert.equal(beforeLoad.length,7)
      assert.equal(await page.locator('.placeholder .provider .loading-logo').count(),4)
      const motion=()=>page.locator('.loading-logo').first().evaluate(el=>getComputedStyle(el,'::after').animationName)
      assert.match(await motion(),/agent-sweep/)
      await shot('shimmer')
      await page.emulateMedia({reducedMotion:'reduce'})
      assert.equal(await motion(),'none')
      await page.emulateMedia({reducedMotion:'no-preference'})
      releaseSettings()
      await button('Connect Gemini').waitFor()
      await page.unroute(settingsUrl,firstLoad)
      assert.deepEqual(await pageLayout(),beforeLoad)
      assert.equal(await page.locator('.provider svg.agent-mark').count(),4)
      assert.equal(await page.locator('.provider .usage').count(),4)
      await button('OpenCode usage').click()
      await page.getByText('Connect OpenCode to check available account limits.').waitFor()
      await button('Close dialog').click()
      await page.locator('.usage-dialog').waitFor({state:'detached'})
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
      assert.ok(await fit(), JSON.stringify(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.agents-page,.provider')].map(el=>[el.className,el.scrollWidth,el.clientWidth]))))
      assert.ok(await page.locator('.connect').evaluateAll(items => items.every(el => el.clientHeight <= 46)))
      await shot('list')
      await button('Connect Codex').click()
      await button('Refresh connection').click()
      await page.context().route('https://openrouter.ai/auth**',async route=>{
        const url=new URL(route.request().url())
        const callback=new URL(url.searchParams.get('callback_url'))
        assert.equal(callback.origin,origin)
        callback.searchParams.set('state',url.searchParams.get('state'))
        callback.searchParams.set('code','test-approval')
        await route.fulfill({contentType:'text/html',body:'<script>location.replace('+JSON.stringify(callback.href)+')</script>'})
      })
      await button('Connect OpenRouter').click()
      await page.getByText('Signed in on the host',{exact:true}).waitFor()
      const forced=[]
      const onRequest=req=>{if(req.url().startsWith(api+'?refresh=1'))forced.push(req.url())}
      page.on('request',onRequest)
      await button('Close dialog').click()
      assert.ok(await button('Connect Gemini').isEnabled())
      await button('Connect OpenRouter').click()
      page.off('request',onRequest)
      assert.deepEqual(forced,[])
      await button('OpenRouter login').click()
      await button('Sign in with OpenRouter').waitFor()
      await page.waitForTimeout(260)
      const positions=await geometry()
      await shot('login')
      await button('Sign in with OpenRouter').click()
      const freeSwitch=page.getByRole('switch',{name:'Show free text models only'})
      assert.ok(await freeSwitch.isChecked())
      assert.equal(await page.locator('.agents-page input[type="checkbox"]').count(),0)
      assert.deepEqual(await geometry(),positions)
      assert.equal(await field('Text model').inputValue(),'openrouter/free')
      await freeSwitch.click()
      assert.ok(!await freeSwitch.isChecked())
      await field('Search text models').fill('Model 12')
      await field('Text model').selectOption('example/model-12')
      await field('Character art').selectOption('example/art')
      await button('Review').click()
      assert.ok(await button('Test & connect').isDisabled())
      assert.deepEqual(await geometry(),positions)
      await button('Back').click()
      await freeSwitch.click()
      assert.ok(await freeSwitch.isChecked())
      await field('Character art').selectOption('')
      await shot('models')
      await button('Review').click()
      let allowUsage
      const holdUsage = new Promise(resolve=>{allowUsage=resolve})
      const usageRoute = /\/api\/settings\/ai-agents\?.*usage=1/
      await page.route(usageRoute,async route=>{await holdUsage;await route.continue()})
      await button('Test & connect').click()
      await button('Manage OpenRouter').waitFor()
      const usageBox=()=>page.locator('.provider .usage-value').evaluateAll(items=>items.map(item=>{
        const {x,y,width,height}=item.getBoundingClientRect()
        return {x,y,width,height}
      }))
      const pendingBox=await usageBox()
      assert.equal(pendingBox.length,4)
      allowUsage()
      await page.getByText('$7.50 left on key',{exact:true}).waitFor()
      assert.deepEqual(await usageBox(),pendingBox)
      await page.unroute(usageRoute)
      const usage = await (await fetch(api+'?usage=1')).json()
      assert.equal(usage.usage.openrouter.meter.today,.32)
      assert.ok(!JSON.stringify(usage).includes(env.INKRAIL_AI_TEST))
      await button('OpenRouter usage').click()
      await page.getByRole('meter',{name:'Key used'}).waitFor()
      assert.equal(await page.getByRole('meter').getAttribute('aria-valuenow'),'25')
      await page.getByText('$0.32',{exact:true}).waitFor()
      await page.getByText('Inkrail workers · last 24 hours',{exact:true}).waitFor()
      if(mobile)assert.equal(Math.round((await page.locator('.usage-dialog').boundingBox()).width),390)
      await shot('usage')
      await button('Close dialog').click()
      assert.ok(!JSON.stringify(await status()).includes(env.INKRAIL_AI_TEST))
      // Let the layout's worker counter finish before a full document unload.
      await page.waitForLoadState('networkidle')
      await page.reload()
      await button('Manage OpenRouter').click()
      await field('Text model').waitFor()
      await button('Account').click()
      assert.equal(await field('API key').count(),0)
      await button('Use API key').click()
      assert.equal(await field('API key').inputValue(),'')
      await button('Back').click()
      await button('Choose models').click()
      await button('Review').click()
      await button('Test & save').click()
      await page.getByText('OpenRouter verified and saved').waitFor()

      await button('Connect Gemini').click()
      await page.getByText('Signed in on the host',{exact:true}).waitFor()
      await shot('cli')
      await button('Choose models').click()
      await field('Text model').waitFor()
      assert.deepEqual(await field('Text model').locator('option').evaluateAll(items=>items.map(el=>el.value)),
        ['gemini-flash','new-preview-77','gemini-pro'])
      await field('Text model').selectOption('gemini-flash')
      assert.deepEqual(await field('Reasoning effort').locator('option').evaluateAll(items=>items.map(el=>el.value)),
        ['gemini-flash-adapt','gemini-flash-fast'])
      await field('Reasoning effort').selectOption('gemini-flash-fast')
      assert.equal(await field('Text model').inputValue(),'gemini-flash')
      await field('Text model').selectOption('gemini-pro')
      assert.equal(await field('Reasoning effort').count(),0)
      await button('Review').click()
      await page.getByRole('switch',{name:/I allow charges/}).click()
      await button('Test & connect').click()
      await button('Manage Gemini').waitFor()
      assert.equal((await status()).providers.find(p=>p.id==='gemini').method,'agy')
      await button('Gemini usage').filter({hasText:'7d 1.1% used'}).click()
      assert.equal(await page.getByRole('meter').getAttribute('aria-valuenow'),'1.1')
      await page.getByText(/^Resets /).waitFor()
      assert.ok(await fit())
      await shot('gemini-usage')
      await button('Close dialog').click()
      // Existing connections must never flash the account page. Exercise a slow
      // catalog, a failed refresh and retry without signing in or billing a test.
      const catalog=/\/api\/settings\/ai-agents$/
      let respond
      const gate=new Promise(resolve=>{respond=resolve})
      const slowCatalog=async route=>{
        if(route.request().method()!=='POST'||route.request().postDataJSON()?.action!=='models')return route.continue()
        await gate
        return route.fulfill({status:503,json:{statusMessage:'Catalog temporarily offline'}})
      }
      await page.route(catalog,slowCatalog)
      await button('Manage Gemini').click()
      await button('Loading models…').waitFor()
      assert.ok(await page.locator('.wizard .agent-shimmer').count()>=2)
      assert.equal(await field('Text model').inputValue(),'gemini-pro')
      assert.ok((await page.locator('.steps [aria-current=step]').innerText()).includes('Models'))
      const pendingModel=await field('Text model').boundingBox()
      const management=await geometry()
      respond()
      await button('Retry models').waitFor()
      await page.unroute(catalog,slowCatalog)
      await button('Retry models').click()
      await button('Review').waitFor()
      assert.equal(await field('Text model').inputValue(),'gemini-pro')
      assert.deepEqual(await field('Text model').boundingBox(),pendingModel)
      assert.deepEqual(await geometry(),management)
      await shot('gemini-manage')
      await button('Account').click()
      await button('Disconnect Gemini').click()
      await button('Disconnect').click()
      await button('Connect Gemini').click()
      await button('Use API key').click()
      await field('API key').fill('incorrect-test-value')
      await button('Choose models').click()
      await page.getByRole('alert').filter({hasText:'API key'}).waitFor()
      assert.deepEqual(await geometry(),positions)
      assert.ok(!(await page.locator('body').innerText()).includes(env.INKRAIL_AI_TEST))
      await field('API key').fill(env.INKRAIL_AI_TEST)
      await button('Choose models').click()
      await field('Character art').selectOption('gemini-image')
      await button('Review').click()
      await page.getByRole('switch',{name:/I allow charges/}).click()
      await shot('review')
      await button('Test & connect').click()
      await button('Manage Gemini').waitFor()
      await button('Gemini usage').click()
      await page.getByText(/Account quota unavailable/).waitFor()
      await button('Close dialog').click()
      await button('Edit order').click()
      const order=await status()
      const first=order.providers.filter(p=>p.connected)[0].id
      assert.equal(first,'openrouter')
      const up='Gemini'
      await button('Move '+up+' up').click()
      await page.getByText('Priority updated').waitFor()
      assert.equal((await status()).providers[0].id,up.toLowerCase())
      await button('Done').click()
      const toggle = page.getByRole('switch',{name:'Enable Gemini'})
      assert.ok(await toggle.isChecked())
      await toggle.click()
      await page.getByText('Gemini disabled',{exact:true}).waitFor()
      assert.ok(!await toggle.isChecked())
      assert.equal((await status()).providers.find(p=>p.id==='gemini').enabled,false)
      await toggle.click()
      await page.getByText('Gemini enabled',{exact:true}).waitFor()
      assert.ok(await toggle.isChecked())
      await button('Connect OpenCode').click()
      if((await status()).openCodeCli){
        await button('Choose models').click()
        await field('Text model').waitFor()
        assert.equal(await field('Text model').inputValue(),'demo-free')
        await button('Back').click()
        await button('Use API key').click()
      }
      await field('API key').fill(env.INKRAIL_AI_TEST)
      await button('Choose models').click()
      await button('Review').click()
      await page.getByRole('switch',{name:/I allow charges/}).click()
      await button('Test & connect').click()
      await button('Manage OpenCode').waitFor()
      await button('OpenCode usage').filter({hasText:'7d 43% used'}).click()
      await page.getByText('OpenCode Go limits').waitFor()
      assert.equal(await page.getByRole('meter').count(),3)
      await page.getByText('Monthly',{exact:true}).waitFor()
      assert.ok(await fit())
      await shot('go-usage')
      await button('Close dialog').click()
      await shot('connected')
      if(mobile)await page.setViewportSize({width:320,height:650})
      assert.ok(await fit())
      if(mobile)await shot('compact')
      for(const provider of ['Gemini','OpenCode','OpenRouter']){
        await button('Manage '+provider).click()
        await field('Text model').waitFor()
        await button('Account').click()
        await button('Disconnect '+provider).click()
        await button('Disconnect').click()
        await button('Connect '+provider).waitFor()
      }
      await page.waitForLoadState('networkidle')
      await page.goto(origin+'/admin')
      await link('AI agent settings').click()
      await button('Connect OpenRouter').waitFor()
      assert.equal((await status()).providers.some(p=>p.connected),false)
      assert.deepEqual(errors,[])
      assert.ok(!log.includes(env.INKRAIL_AI_TEST))
    } catch (error) {
      await shot('error')
      for (const p of (await status()).providers.filter(p => p.connected && p.id !== 'codex')) {
        await post({action:'disconnect',provider:p.id,revision:(await status()).revision})
      }
      throw error
    } finally {await browser.close()}
  })
})
