import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createError } from 'h3'
import { nativeClients, type NativeClient, type ClientState, type HostSessions } from '../../../shared/utils/ai-agents'
import { cliCommand, hasClient, launchClient, statusCommand, stopClient } from './cli-host'
import { GoogleAcp } from './acp'
import { AgentFailure } from './errors'

export async function signedIn(id:NativeClient):Promise<boolean> {
  if(!hasClient(id))return false
  if(id==='agy')return statusCommand(id,['login','--status'])
  if(id==='ori')return statusCommand(id,['auth','--json'],s=>JSON.parse(s).data?.authenticated===true)
  if(id==='opencode-cli')return statusCommand(id,['auth','list'],s=>s.replace(/\x1b\[[0-9;]*m/g,'')
    .split(/\r?\n/).some(line=>/\bOpenCode(?: Zen)?\s+(?:api|oauth)\b/i.test(line)))
  // Never trigger an interactive Google login while just listing providers.
  const folder=join(process.env.GEMINI_CLI_HOME || homedir(),'.gemini')
  if(!['settings.json','oauth_creds.json'].some(file=>existsSync(join(folder,file))) && !process.env.GOOGLE_APPLICATION_CREDENTIALS)return false
  const cli=new GoogleAcp('gemini-cli')
  try{return !!(await cli.models(AbortSignal.timeout(8000))).length}
  catch{return false} finally{cli.close()}
}

const checks=new Map<NativeClient,{expires:number,pending:boolean,task:Promise<ClientState>}>()
export async function hostSessions(refresh=false):Promise<HostSessions> {
  const sessions={} as HostSessions
  await Promise.all(nativeClients.map(async id=>{
    if(!hasClient(id)){sessions[id]='unavailable';return}
    let found=checks.get(id)
    if(!found || !found.pending && (found.expires<=Date.now() || refresh)){
      const task=signedIn(id).then((ok):ClientState=>ok?'connected':'signed-out').catch(():ClientState=>'unavailable')
      const record={task,expires:Date.now()+60_000,pending:true}
      void task.finally(()=>{record.pending=false})
      found=record
      checks.set(id,found)
    }
    sessions[id]=await found.task
  }))
  return sessions
}

type Client='ori'|'agy'
type Login={client:Client, child:ReturnType<typeof launchClient>, state:'waiting'|'connected'|'failed',
  timer:ReturnType<typeof setTimeout>, submitted:boolean}
const pending=new Map<string,Login>()
const expired=()=>createError({statusCode:410,statusMessage:'CLI sign-in expired. Start again.'})

function cancel(id:string) {
  const login=pending.get(id)
  if(!login)return
  pending.delete(id)
  clearTimeout(login.timer)
  stopClient(login.child)
}

export async function startCliLogin(client: Client) {
  if(!hasClient(client))throw new AgentFailure('model')
  if(await signedIn(client)){
    checks.delete(client)
    return {state:'connected' as const}
  }
  for(const [id,login] of pending)if(login.client===client){
    if(login.state==='waiting')throw createError({statusCode:409,statusMessage:'Finish the current CLI sign-in or wait for it to expire.'})
    cancel(id)
  }
  const id=randomUUID()
  const child=launchClient(cliCommand(client,['login','--no-browser']))
  const login:Login={client,child,state:'waiting',timer:setTimeout(()=>cancel(id),300_000).unref(),submitted:false}
  pending.set(id,login)
  return new Promise<{state:'waiting',url:string,id:string}>((resolve,reject)=>{
    let buffer='',ready=false
    const timeout=setTimeout(fail,15_000)
    function fail(){
      clearTimeout(timeout)
      if(ready){login.state='failed';return}
      cancel(id)
      reject(createError({statusCode:502,statusMessage:'CLI sign-in did not start. Check the host and retry.'}))
    }
    function output(chunk:Buffer){
      if(ready)return
      buffer=(buffer+chunk.toString()).replace(/\x1b\[[0-9;]*m/g,'').slice(-16384)
      const target=buffer.match(client==='agy'?/https:\/\/accounts\.google\.com\/o\/oauth2\/[^\s]+(?=\s)/:/https:\/\/openrouter\.ai\/auth\?[^\s]+(?=\s)/)?.[0]
      if(!target)return
      try {
        const url=new URL(target)
        if(!url.searchParams.has('code_challenge')||url.searchParams.get('code_challenge_method')!=='S256')return fail()
        if(client==='ori'){
          const cb=new URL(url.searchParams.get('callback_url') || '')
          if(!['localhost','127.0.0.1','[::1]'].includes(cb.hostname))return fail()
        }
        ready=true
        buffer=''
        clearTimeout(timeout)
        resolve({state:'waiting',url:url.href,id})
      }catch{fail()}
    }
    child.stdout.on('data',output)
    child.stderr.on('data',output)
    child.stdin.on('error',fail)
    child.on('error',fail)
    child.on('close',async code=>{
      if(!ready||code!==0){fail();return}
      checks.delete(client)
      login.state=await signedIn(client).catch(()=>false)?'connected':'failed'
      checks.delete(client)
    })
  })
}

export function cliLoginStatus(id:string,stop=false){
  if(stop){cancel(id);return {state:'cancelled'}}
  const login=pending.get(id)
  if(!login)throw expired()
  if(login.state!=='waiting')cancel(id)
  return {state:login.state}
}

export function submitCliCode(id:string,code:string){
  const login=pending.get(id)
  if(!login||login.state!=='waiting'||login.client!=='agy'||login.submitted||!login.child.stdin.writable)throw expired()
  login.submitted=true
  login.child.stdin.end(code+'\n')
  return {state:'waiting'}
}
