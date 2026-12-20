import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Disposable fixture for the real source runner. No network or persistent
// profile is used. Its buttons only change local DOM text and colors.
const tabs = new Map()
// Exercise a small, off-center color swatch inside a second origin, with the
// real nested image viewer. All requests are fulfilled in memory.
const palette = '<!doctype html><style>body{margin:0;background:#102344;color:white;font:16px system-ui}h1{padding:24px}iframe{position:fixed;left:16px;top:60vh;border:0;width:240px;height:88px}</style>' +
  '<h1>Sky color</h1><iframe title="Color palette" src="https://colors.invalid/"></iframe>' +
  '<script>addEventListener("message",e=>{if(e.origin==="https://colors.invalid" && e.data==="green"){document.body.style.background=document.title==="Received"?"#3455dd":"#118657";document.title="Received"}})</script>'
const swatch = '<!doctype html><style>body{margin:0;color:white;font:14px system-ui}button{position:absolute;top:16px;left:12px;width:24px;height:24px;border:0;background:#a3ff33;border-radius:12px}span{position:absolute;left:48px;top:18px}</style>' +
  '<button aria-label="Green" onclick="parent.postMessage(\'green\',\'https://images.invalid\')"></button><span>Spring green</span>'
const html = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
  '*{box-sizing:border-box}body{margin:0;background:#f6f7fb;color:#243045;font:15px system-ui;height:210vh}' +
  'section{height:100vh;display:grid;place-items:center}main{padding:24px;width:min(340px,94vw);background:white;border-radius:16px;box-shadow:0 4px 28px #28324014}' +
  'h1{font-size:22px;letter-spacing:-.6px;margin:9px 0}small{color:#526181}p{line-height:1.45;color:#526181}' +
  'button{display:block;background:#38457c;color:#fff;border:0;width:100%;height:48px;border-radius:10px;font-weight:600;font-size:16px}' +
  '#note{font-size:13px;color:#657190;text-align:center;margin-bottom:0}a{color:#4659c0}</style>' +
  '<section><main><small>DEMO LIBRARY</small><h1>Reader preview</h1><p>Try a tap from your phone. This sample page runs entirely on the PC.</p>' +
  '<button onclick="this.textContent=\'Tap received\';this.style.background=\'#167558\';document.title=\'Received\'">Test tap</button>' +
  '<p id="note">Scroll down to check the next section</p></main></section>' +
  '<section style="background:#aadccd"><main><h1>Second section</h1><a href="https://other.invalid/">Leave test page</a></main></section>'

export default {
  async metadata() { throw Error('Not a book') },
  async threads({action,allowLoginHandoff,username,password}) {
    if(action!=='connect')return {status:'signed_out'}
    if(!allowLoginHandoff)return {status:'close_browser'}
    return {status:username==='demo' && password==='sample' ? 'ok' : 'invalid_credentials'}
  },
  verificationTab(target) { return tabs.get(target)?.tab },
  async browser({ action, target, mediaToken, viewport }, { dataDir }) {
    let { browser, tab } = tabs.get(target) || {}
    if (action === 'open' && !tab) {
      const executablePath = await readFile(join(dataDir,'test-browser.txt'),'utf8').catch(()=>undefined)
      browser = await chromium.launch({ headless:true, executablePath, chromiumSandbox:true })
      tab = await browser.newPage({ viewport:viewport || { width:1280, height:900 }, serviceWorkers:'block' })
      const image = target === 'images' && !!mediaToken
      await tab.route('**/*', route => route.fulfill({ contentType:'text/html',
        body:image ? (new URL(route.request().url()).origin === 'https://colors.invalid' ? swatch : palette) : html }))
      await tab.goto(target === 'images' ? 'https://images.invalid/' : 'https://library.invalid/')
      tabs.set(target,{browser,tab})
    }
    if (action === 'close') {
      const imageReady=target === 'images' && tab && (await tab.title()) === 'Received'
      await browser?.close()
      tabs.delete(target)
      browser = tab = undefined
      return {status:'CLOSED',canClose:false,...(target==='images' && {imageReady})}
    }
    if(!tab) return {status:'CLOSED'}
    if((await tab.title())==='Received') return {status:'READY',canClose:true}
    return {status:'VERIFICATION_REQUIRED',canClose:true,...(target==='images' && {imageIssue:'verification'}),
      ...(!target && {forumIssue:'verification'})}
  }
}
