import { execFile } from 'node:child_process'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { promisify } from 'node:util'
import { createError } from 'h3'
import { identifyWebApp, parseListeningPorts, type AppListener } from '../utils/app-listeners'
import { installedPresets, controlManagedApp } from './managed-apps'
import { registeredApps, launchRegisteredApp } from './app-registry'
import { localAddress, portScope, validAppPath, type AppDirectory, type LocalApp, type AppDetails } from '../../shared/utils/local-apps'

const execFileAsync = promisify(execFile)
type Probe = { protocol:'http'|'https', status:number, title:string, server:string, path:string }
type Snapshot = { listeners:AppListener[], checks:Map<number,Probe>, checkedAt:number }
let cache:Snapshot|undefined
let scanning:Promise<Snapshot>|undefined

// Discovery is restricted to listeners reported by this computer. It never
// accepts a host from a request or follows a redirect to probe another host.
async function listeningPorts(includeSelf=false) {
  const { stdout } = await execFileAsync('netstat',['-ano','-p','tcp'],{windowsHide:true,timeout:5000})
  return parseListeningPorts(stdout,includeSelf ? undefined : process.pid)
    .filter(row => row.addresses.every(ip=>isIP(ip)))
}

function probe(listener:AppListener, protocol:Probe['protocol']):Promise<Probe|null> {
  const hosts=listener.addresses
  const host=hosts.includes('0.0.0.0') ? '127.0.0.1' : hosts.includes('::') ? '::1' : hosts.find(localAddress) || hosts[0]
  const transport=protocol==='https' ? https : http
  return new Promise(resolve=>{
    let done=false
    const finish=(value:Probe|null)=>{
      if (done) return
      done=true
      clearTimeout(deadline)
      resolve(value)
      request.destroy()
    }
    const request=transport.request({
      host, port:listener.port, path:'/', method:'GET', agent:false, rejectUnauthorized:false,
      headers:{ accept:'text/html,application/xhtml+xml,*/*;q=0.5','user-agent':'Inkrail-App-Discovery/1.0' }
    },response=>{
      const chunks:Buffer[]=[]
      let size=0
      const read=()=>{
        const body=Buffer.concat(chunks).toString('utf8')
        const title=body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g,' ').trim().slice(0,100) || ''
        const redirect=response.headers.location?.split(/[?#]/,1)[0] || '/'
        finish({protocol,status:response.statusCode || 0,title,server:String(response.headers.server || ''),
          path:validAppPath(redirect) && redirect.length<=256 ? redirect : '/'})
      }
      response.on('data',(chunk:Buffer)=>{
        chunks.push(chunk.subarray(0,65536-size))
        size+=chunk.length
        if (size>=65536) read()
      })
      response.once('end',read)
      response.once('error',()=>finish(null))
      response.once('aborted',()=>finish(null))
    })
    const deadline=setTimeout(()=>finish(null),700)
    request.once('error',()=>finish(null))
    request.end()
  })
}

async function scan():Promise<Snapshot> {
  const listeners=await listeningPorts()
  const checks=new Map<number,Probe>()
  let cursor=0
  await Promise.all(Array.from({length:Math.min(listeners.length,12)},async()=>{
    while (cursor<listeners.length) {
      const item=listeners[cursor++]!
      const plain=await probe(item,'http')
      const secure=!plain || (plain.status===400 && !plain.title) ? await probe(item,'https') : null
      const match=secure || plain
      if (match) checks.set(item.port,match)
    }
  }))
  return cache={listeners,checks,checkedAt:Date.now()}
}

export function directoryRows(snapshot:Snapshot|null, saved:AppDetails[], owner:boolean, presets=installedPresets()) {
  const listeners=new Map(snapshot?.listeners.map(item => [item.port,item]))
  const rows:LocalApp[]=[]
  const checks=snapshot?.checks
  const add=(row:Pick<LocalApp,'id'|'kind'|'name'|'port'|'protocol'|'path'|'canStart'|'canRestart'|'icon'>)=>{
    const listener=listeners.get(row.port)
    rows.push({...row, running:snapshot ? !!listener : null, status:checks?.get(row.port)?.status || 0,
      addresses:listener?.addresses || [],scope:listener ? portScope(listener.addresses) : null})
    listeners.delete(row.port)
  }
  for (const item of saved) {
    const {id,name,port,path,protocol}=item
    add({id,name,port,path,protocol,kind:'saved',canStart:owner && !!item.starter,icon:Array.from(name)[0]!.toUpperCase()})
  }
  for (const preset of presets) {
    // Never claim a port using a page title returned by an unrelated app.
    if (saved.some(app=>app.port===preset.port)) continue
    const check=checks?.get(preset.port)
    add({id:preset.id, kind:'preset', name:preset.name, port:preset.port, icon:preset.icon,
      protocol:check?.protocol || 'http', path:check?.path || '/', canStart:owner, canRestart:owner && preset.canRestart})
  }
  for (const {port} of listeners.values()) {
    const check=checks?.get(port)
    // An open reading server has always displayed web links. Other local
    // listeners, host paths and launch actions require the owner's session.
    if (!check && !owner) continue
    const identity=check ? identifyWebApp(port,check.title,check.server) : null
    const name=identity?.name || 'Port '+port
    const icon=identity?.known ? identity.icon : check?.title ? Array.from(name)[0]!.toUpperCase() : ''
    const path=name==='Plex' && check?.path==='/' ? '/web/index.html' : check?.path || '/'
    add({name,icon,kind:'found',id:null,port,path,protocol:check?.protocol || 'tcp',canStart:false})
  }
  return rows
}

export async function discoverWebApps(owner:boolean, quick=false, force=false):Promise<AppDirectory> {
  const saved=await registeredApps()
  let snapshot:Snapshot|null=null
  let scanned=false
  try {
    if (!force && cache && Date.now()-cache.checkedAt < 15000) {
      snapshot=cache
      scanned=true
    } else if (quick) {
      snapshot={listeners:await listeningPorts(),checks:new Map(),checkedAt:Date.now()}
    } else {
      // Share in-flight probes across tabs, including rapid manual refreshes.
      scanning ||= scan().finally(()=>{scanning=undefined})
      snapshot=await scanning
      scanned=true
    }
  } catch { /* A failed scan must not turn saved apps into stopped apps. */ }
  return {owner,checkedAt:snapshot?.checkedAt || 0, scanned, scanError:!snapshot, apps:directoryRows(snapshot,saved,owner)}
}

const starting=new Set<number>()
const conflict=(statusMessage:string)=>createError({statusCode:409,statusMessage})
export async function runApp(id:string, action:'start'|'restart') {
  const saved=(await registeredApps()).find(item=>item.id===id)
  const preset=!saved && installedPresets().find(item=>item.id===id)
  const definition=saved || preset
  if (!definition) throw createError({statusCode:404,statusMessage:'App not found.'})
  const {port}=definition
  if (starting.has(port)) throw conflict('A launch is already in progress on this port.')
  starting.add(port)
  let launched=false
  try {
    const listener=(await listeningPorts(true)).find(row=>row.port===port)
    if (listener && action==='start') throw conflict('That port is already in use. Refresh Apps.')
    if (action==='restart' && (saved || !listener?.pid || listener.pid===process.pid)) throw conflict('This app cannot be restarted from Inkrail.')
    if (saved) await launchRegisteredApp(saved)
    else await controlManagedApp(id,action,{running:!!listener,port})
    launched=true
    cache=undefined
    return {ok:true,port}
  } catch (error:any) {
    if (error?.statusCode) throw error
    throw createError({statusCode:502,statusMessage:'Could not start the app on the host PC.'})
  } finally {
    if (launched) setTimeout(()=>starting.delete(port),6000).unref()
    else starting.delete(port)
  }
}
