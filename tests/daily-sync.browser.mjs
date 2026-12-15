// Set INKRAIL_TEST_PORT to an isolated build. Intercept every API call.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'

const origin = 'http://127.0.0.1:' + (process.env.INKRAIL_TEST_PORT || 4024)
function entry(id, title, mediaType, status, enabled = true) {
  return {
    id, enabled, localTime:'06:00', timezone:'Asia/Jakarta',
    nextRunAt:'2027-01-16T23:00:00.000Z', lastRunAt:'2027-01-15T23:00:00.000Z',
    lastStatus:status, error:status === 'FAILED' ? 'Source request failed' : null,
    novel:{ id, slug:id, titleOriginal:title, mediaType },
    result:{added:1,queued:1,total:12}
  }
}

for (const engine of [webkit, chromium]) test(engine.name() + ' navigates the Daily sync tree and edits one list without changing the other', async () => {
  const browser = await engine.launch()
  try {
    const p = await browser.newPage({viewport:{width:402,height:874},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    p.setDefaultTimeout(8500)
    const errors = []
    p.on('pageerror', e => errors.push(e.message))
    const items = [
      entry('first','Train to Summer','NOVEL','SUCCESS'),
      entry('second','The Night We Got Lost on the Other Side of the Station','NOVEL','FAILED',false),
      entry('art','Lanterns','MANGA','NOT_RUN')
    ]
    const writes = []
    let requests = 0, fail = false, translation = true
    const initial = Promise.withResolvers()
    await p.route('**/api/**', async r => {
      const url = new URL(r.request().url()), method = r.request().method()
      if (url.pathname === '/api/schedules') {
        requests++
        await initial.promise
        return r.fulfill({json:{items,translation}})
      }
      if (url.pathname.startsWith('/api/schedules/')) {
        const id = url.pathname.split('/').at(-1)
        const i = items.findIndex(entry=>entry.id===id)
        writes.push({method,id,body:method==='PATCH'?r.request().postDataJSON():null})
        if (i < 0 || fail) return r.fulfill({status:400,json:{statusMessage:'Unable to make that change'}})
        if (method === 'DELETE') items.splice(i,1)
        else Object.assign(items[i], r.request().postDataJSON())
        return r.fulfill({json:method === 'DELETE' ? {ok:true} : items[i]})
      }
      return r.fulfill({json:url.pathname.endsWith('worker-count')?0:{}})
    })
    await p.goto(origin+'/library')
    await p.waitForFunction(()=>document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$router)
    await p.locator('.room-tools-trigger').tap()
    await p.locator('.room-tool-links .daily-branch button').tap()
    await p.locator('.room-tool-links .daily-branch a[href="/schedules/novels"]').tap()
    const skeleton = p.locator('.sync-loading .sync-row').first()
    await skeleton.waitFor()
    await p.locator('.room-tools-trigger.chosen [data-portrait="novels"]').waitFor()
    await p.evaluate(()=>document.fonts.ready)
    const before = await skeleton.boundingBox()
    initial.resolve()
    const rows = p.locator('article.sync-row')
    await rows.first().waitFor()
    assert.equal(await rows.count(),2)
    assert.deepEqual(await rows.first().boundingBox(),before)
    await p.getByText('Source request failed').waitFor()
    assert.equal(await rows.first().locator('.sync-copy').getAttribute('href'),'/novels/first')
    for (const [width,height] of [[320,640],[375,667],[402,874],[874,402],[1180,800],[402,874]]) {
      await p.setViewportSize({width,height})
      await p.waitForFunction(width=>innerWidth===width,width)
      const issue = await p.evaluate(() => {
        const els = [...document.querySelectorAll('.sync-row, .sync-row :is(button,label,a),.sync-tabs a')]
        return els.filter(el=>{
          const r = el.getBoundingClientRect()
          return r.left < 0 || r.right > innerWidth+1 || r.width < 44 || r.height < 44
        }).map(el=>[el.className,el.getBoundingClientRect().toJSON()])
      })
      assert.deepEqual(issue,[])
    }
    const pause = p.getByRole('switch',{name:'Pause Train to Summer'})
    fail = true
    await pause.tap()
    await p.getByText('Unable to make that change').waitFor()
    assert.equal(await pause.isChecked(),true)
    fail = false
    await pause.tap()
    await p.getByRole('switch',{name:'Resume Train to Summer'}).waitFor()
    assert.equal(items[0].enabled,false)
    await p.locator('.room-tools-trigger').tap()
    const branch = p.locator('.room-tool-links .daily-branch')
    const toggle = branch.getByRole('button',{name:'Daily sync'})
    await toggle.tap()
    assert.equal(await toggle.getAttribute('aria-expanded'),'false')
    await toggle.tap()
    await branch.getByRole('link',{name:'Manga'}).tap()
    await p.waitForURL(origin+'/schedules/manga')
    await p.locator('.room-tools-trigger.chosen [data-portrait="manga"]').waitFor()
    await p.locator('.sync-row .sync-copy[href="/manga/art"]').waitFor()
    assert.equal(await rows.count(),1)
    assert.equal(requests,1)
    const button = name => p.getByRole('button',{name,exact:true})
    const edit = button('Edit schedule for Lanterns')
    assert.equal(await rows.locator('select').count(),0)
    await edit.tap()
    assert.equal(await p.getByRole('combobox',{name:'New chapters'}).count(),0)
    await p.getByLabel('Daily time').fill('08:35')
    await p.getByLabel('Time zone',{exact:true}).fill('Not/AZone')
    await button('Save changes').tap()
    await p.getByRole('alert').waitFor()
    assert.equal(writes.length,2)
    await p.getByLabel('Time zone',{exact:true}).fill('Asia/Tokyo')
    await button('Save changes').tap()
    await rows.getByText('08:35').waitFor()
    assert.equal(items[2].timezone,'Asia/Tokyo')
    await edit.tap()
    await button('Remove').tap()
    await button('Cancel').tap()
    assert.equal(items.length,3)
    await button('Remove').tap()
    await button('Remove schedule').tap()
    await p.getByRole('heading',{name:'No manga scheduled'}).waitFor()
    assert.equal(await p.getByRole('link',{name:'Open library'}).getAttribute('href'),'/library?media=MANGA')
    assert.deepEqual(writes.map(write=>write.id),['first','first','art','art'])
    assert.equal(writes.at(-1).method,'DELETE')
    await p.locator('.sync-tabs a[href="/schedules/novels"]').tap()
    await p.getByRole('switch',{name:'Resume Train to Summer'}).waitFor()
    assert.equal(await rows.count(),2)
    const mode = p.getByRole('combobox',{name:'Sync mode for Train to Summer'})
    const other = rows.nth(1).getByRole('combobox')
    assert.equal(await mode.inputValue(),'translate')
    fail = true
    await mode.selectOption('download')
    await p.getByText('Unable to make that change').waitFor()
    assert.equal(await mode.inputValue(),'translate')
    fail = false
    await mode.selectOption('download')
    await p.waitForFunction(()=>document.querySelector('.sync-row select')?.disabled===false)
    assert.equal(items[0].translateAfterDownload,false)
    assert.equal(items[0].enabled,false)
    assert.equal(await other.inputValue(),'translate')
    assert.deepEqual(writes.at(-1).body,{translateAfterDownload:false})
    const editFirst=button('Edit schedule for Train to Summer')
    await editFirst.tap()
    const editor=p.getByRole('combobox',{name:'New chapters'})
    assert.equal(await editor.inputValue(),'download')
    await editor.selectOption('translate')
    await button('Save changes').tap()
    await p.getByRole('dialog').waitFor({state:'detached'})
    assert.deepEqual(writes.at(-1).body,{translateAfterDownload:true})
    assert.equal(await mode.inputValue(),'translate')
    assert.equal(items[0].enabled,false)
    await other.selectOption('download')
    await p.waitForFunction(()=>document.querySelector('.sync-row select')?.disabled===false)
    assert.equal(items[1].translateAfterDownload,false)
    await p.setViewportSize({width:1280,height:900})
    await p.locator('.room-secondary .daily-branch a[href="/schedules/manga"]').click()
    await p.waitForURL(origin+'/schedules/manga')
    assert.equal(requests,1)
    // Intercept only client requests. A direct visit would read the host's real SSR data.
    async function reopen() {
      await p.goto(origin+'/library')
      await p.waitForFunction(()=>document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$router)
      await p.evaluate(()=>document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/schedules/novels'))
      await other.waitFor()
    }
    await reopen()
    assert.equal(await other.inputValue(),'download')
    assert.equal(await mode.inputValue(),'translate')
    translation=false
    await reopen()
    await mode.waitFor()
    assert.equal(await mode.isDisabled(),true)
    assert.equal(await mode.inputValue(),'download')
    await editFirst.click()
    assert.equal(await editor.isDisabled(),true)
    await p.getByText('Translation is off on this host.',{exact:true}).waitFor()
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
