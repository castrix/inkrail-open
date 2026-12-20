import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4024)
for (const engine of [webkit, chromium]) test(engine.name() + ' searches guides, opens screenshots and follows local links', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({ viewport:{width:402,height:874},hasTouch:true,isMobile:true,serviceWorkers:'block',reducedMotion:'reduce' })
    const errors = [], writes = []
    p.setDefaultTimeout(10000)
    p.on('pageerror',err=>errors.push(err.message))
    p.on('console',msg=>{ if (/hydration|unhandled error/i.test(msg.text())) errors.push(msg.text()) })
    await p.route('**/*', r=>{
      const url = new URL(r.request().url())
      if (r.request().method()!=='GET') { writes.push(url.pathname); return r.abort() }
      if (url.origin !== origin) return r.abort()
      return r.continue()
    })
    await p.goto(origin+'/docs')
    const search=p.getByRole('searchbox',{name:'Search the guides'})
    await search.waitFor()
    await p.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false)
    const links = p.locator('.guide-links a')
    assert.equal(await links.count(),12)
    assert.equal(await p.locator('.guide-links a[href="/docs/character-art"]').count(),1)
    await search.fill('HTTPS by IP')
    await p.locator('.guide-links a[href="/docs/hosting"]').waitFor()
    await search.fill('zzempty')
    await p.getByText('No guide found').waitFor()
    await search.fill('Recycle Bin')
    await p.locator('.guide-links a[href="/docs/library"]').tap()
    const first=p.locator('.guide-shot').first()
    await first.waitFor()
    await first.tap()
    const dialog=p.getByRole('dialog')
    await dialog.waitFor()
    await p.waitForFunction(()=>document.querySelector('dialog img')?.naturalWidth===804)
    await dialog.getByRole('button',{name:'Close dialog'}).tap()
    assert.equal(await dialog.count(),0)
    const checkWidth=async()=> {
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),p.url())
    }
    for (const width of [320,402,1280]){
      await p.setViewportSize({width,height:874})
      await checkWidth()
    }
    await p.getByRole('link',{name:'Help & docs',exact:true}).filter({visible:true}).last().click()
    await p.waitForURL(origin+'/docs')
    await p.locator('.guide-links a[href="/docs/start"]').click()
    await p.locator('.guide-article a[href="/docs/launcher"]').click()
    await p.waitForURL(origin+'/docs/launcher')
    await p.goto(origin+'/docs/hosting#apps')
    assert.equal(await p.locator('#https-by-ip').count(),1)
    await p.locator('#apps').waitFor()
    await p.waitForFunction(()=>{ const y = document.getElementById('apps')?.getBoundingClientRect().top; return y>=0 && y<innerHeight })
    assert.match(await p.locator('.guide-bar [target="_blank"]').getAttribute('href'), /github\.com\/castrix\/inkrail-open\/blob\/main\/docs\/hosting\.md$/)
    // The next goto replaces the document. Let the header's initial worker-count
    // request settle first so WebKit doesn't report its cancellation as a page error.
    await p.waitForLoadState('networkidle')
    await p.setViewportSize({width:320,height:874})
    await p.goto(origin+'/docs/browse#optional-repository-example')
    await p.waitForFunction(()=>document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$nuxt?.isHydrating === false)
    const example=p.locator('#optional-repository-example + p + ol')
    await example.waitFor()
    await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copied=text}}}))
    await example.getByRole('button',{name:'Copy URL'}).tap()
    await example.getByText('Copied',{exact:true}).waitFor()
    assert.equal(await p.evaluate(()=>window.copied),'https://github.com/keiyoushi/extensions/raw/repo/index.pb')
    await checkWidth()
    assert.deepEqual(writes,[])
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
