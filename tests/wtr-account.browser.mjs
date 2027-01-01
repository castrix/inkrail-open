// A local build serves the app. All sign-in and status responses are synthetic.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chromium, webkit} from 'playwright'

const origin='http://127.0.0.1:'+(process.env.INKRAIL_TEST_PORT || 4023)
const source={id:'wtr-lab',name:'WTR-LAB',icon:'W',engine:'Windows WebView2',
  enabled:true,verificationView:true,waiting:1,running:true,host:'wtr-lab.com'}
const manifest={...source,mediaType:'NOVEL',version:'1.0.7',baseUrl:'https://wtr-lab.com',
  capabilities:['browser'],settings:[{key:'browserEngine',type:'select',label:'Browser',default:'Chromium',options:['Windows WebView2','Chromium']}]}
for(const engine of [chromium,webkit])test(engine.name()+' keeps the WTR-LAB field focused during status checks',async()=>{
  const browser=await engine.launch()
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'})
    page.setDefaultTimeout(9000)
    const errors=[], submissions=[]
    let signedIn=false
    page.on('pageerror',e=>errors.push(e.name))
    await page.route('**/api/**',async route=>{
      const req=route.request(), path=new URL(req.url()).pathname
      const reply=json=>route.fulfill({json}).catch(()=>{})
      if(path==='/api/extensions')return reply({installed:[{manifest,publisher:"ab".repeat(32),enabled:true,configuredKeys:[],settings:{browserEngine:source.engine}}]})
      if(path==='/api/browser/sessions')return reply({owner:true,canControl:true,local:true,sources:[source]})
      if(path==='/api/sources/wtr-lab/browser')return reply({canClose:true,checkedAt:Date.now(),lastReadyAt:null,
        status:signedIn?'READY':'VERIFICATION_REQUIRED',accountStep:signedIn?'signed_in':'two_step'})
      if(path==='/api/extensions/wtr-lab/account'){
        submissions.push([req.method(),req.postDataJSON(),req.headers()['x-inkrail-view']])
        signedIn=true
        return reply({step:'signed_in'})
      }
      if(path.endsWith('/worker-count'))return reply(0)
      return reply({})
    })
    await page.goto(origin+'/login')
    await page.waitForFunction(()=>document.querySelector('#__nuxt').__vue_app__?.config.globalProperties.$router)
    await page.evaluate(()=>document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/extension-settings?source=wtr-lab'))
    await page.getByRole('link',{name:'install the WebView2 helper'}).waitFor()
    const account=page.getByRole('region',{name:'WTR-LAB account'})
    const field=account.getByPlaceholder('Paste magic link')
    await account.getByText(/Paste the link from your email/).waitFor()
    assert.equal(await field.getAttribute('type'),'password')
    await field.fill('https://example.invalid/auth/magic-link?token=sample_1234567890')
    await field.press('Enter')
    await account.getByRole('alert').waitFor()
    assert.equal(submissions.length,0)
    const link='https://wtr-lab.com/auth/magic-link?token=sample_1234567890&target=%2Fen%2Fnovel-list'
    await field.fill(link)
    await page.waitForResponse(response=>response.url().endsWith('/api/sources/wtr-lab/browser'))
    assert.ok(await field.evaluate(el=>document.activeElement===el))
    await account.getByRole('button',{name:'Use magic link'}).click()
    await account.getByText('Signed in to WTR-LAB.').waitFor()
    assert.equal(await field.count(),0)
    assert.deepEqual(submissions,[['POST',{action:'magicLink',link},'1']])
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})
