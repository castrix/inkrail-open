// A short, silent color chart. No video downloads or external hosts needed.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,readdir,unlink,rmdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import ffmpeg from 'ffmpeg-static'
import assert from 'node:assert/strict'

async function segments() {
  const folder=await mkdtemp(resolve('work','forum-stream-'))
  try {
    await promisify(execFile)(ffmpeg,[
      '-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=240x136:rate=15','-t','5',
      '-c:v','libx264','-threads','1','-preset','ultrafast','-pix_fmt','yuv420p','-g','15','-keyint_min','15','-sc_threshold','0',
      '-an','-f','dash','-hls_playlist','1','-seg_duration','1','-use_template','1','-use_timeline','1','manifest.mpd'
    ],{cwd:folder,windowsHide:true,timeout:16000})
    const files=new Map()
    for(const name of await readdir(folder))files.set(name,await readFile(join(folder,name)))
    return files
  } finally {
    for(const name of await readdir(folder))await unlink(join(folder,name))
    await rmdir(folder)
  }
}

export async function checkForumStreams(page) {
  const files=await segments()
  const host='https://media.example.org/'
  const routePattern=host+'**'
  const requests=[]
  const serve=async route=>{
    const req=route.request()
    const name=new URL(req.url()).pathname.slice(1)
    requests.push(name)
    if(!files.has(name))return route.fulfill({status:404,body:''})
    const headers={'access-control-allow-origin':'*','cache-control':'no-store','access-control-allow-headers':'Range','access-control-allow-methods':'GET,HEAD,OPTIONS'}
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204})
    assert.equal(req.headers().cookie,undefined)
    const contentType=name.endsWith('.mpd')?'application/dash+xml':name.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp4'
    return route.fulfill({headers,contentType,body:files.get(name)})
  }
  await page.route(routePattern,serve)
  try{
    for(const [label,playlist] of [['HLS','media_0.m3u8'],['DASH','manifest.mpd']]){
      const before=requests.length
      const button=page.getByRole('button',{name:'Play '+label,exact:true})
      await button.tap()
      const dialog=page.getByRole('dialog',{name:label+' player',exact:true})
      const video=dialog.locator('video')
      try {
        await page.waitForFunction(()=>document.querySelector('.embed-dialog video')?.readyState>=1,null,{timeout:12000})
        const info=await video.evaluate(async v=>{
          v.muted=true
          await v.play()
          return [v.videoWidth,v.videoHeight,Math.round(v.duration)]
        })
        assert.deepEqual(info,[240,136,5])
        await page.waitForFunction(()=>document.querySelector('.embed-dialog video')?.currentTime>.15)
        await video.evaluate(v=>{v.currentTime=2.5})
        await page.waitForFunction(()=>{const v=document.querySelector('.embed-dialog video');return v?.currentTime>2.65 && !v.seeking && !v.paused})
        assert.equal(await dialog.locator('iframe').count(),0)
        assert.ok(requests.slice(before).includes(playlist) && requests.slice(before).some(p=>p.endsWith('.m4s')))
      } catch (error) {
        console.log(label,'fixture files',requests.slice(before, before+10),'state',await dialog.innerText().catch(()=>'closed'))
        throw error
      }
      await dialog.getByRole('button',{name:'Close player'}).tap()
      await dialog.waitFor({state:'detached'})
      const stopped=requests.length
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
      assert.equal(requests.length,stopped)
    }
  } finally {await page.unroute(routePattern,serve)}
  console.log('chromium HLS and DASH • synthetic decode, playback, seek and teardown passed')
}
