import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import type { NativeClient } from '../../../shared/utils/ai-agents'
import { AgentFailure } from './errors'

export type CliCommand = { executable:string, args:string[], env:NodeJS.ProcessEnv, cwd:string }
const win = process.platform === 'win32'
const binRoot = resolve('.runtime/ai')
const names = { agy:'agy', 'gemini-cli':'gemini', ori:'ori', 'opencode-cli':'opencode' }
const override = { agy:'INKRAIL_AGY_PATH', 'gemini-cli':'INKRAIL_GEMINI_CLI_PATH', ori:'INKRAIL_ORI_PATH', 'opencode-cli':'INKRAIL_OPENCODE_PATH' }
const geminiEntry = 'node_modules/@google/gemini-cli/bundle/gemini.js'

function executable(id:NativeClient) {
  const pinned = process.env[override[id]]
  if (pinned) return isAbsolute(pinned) && existsSync(pinned) ? pinned : undefined
  const name = names[id]+(win?'.exe':'')
  const dirs = (process.env.PATH || '').split(delimiter).filter(isAbsolute)
  const files = [join(binRoot,name),...dirs.map(dir=>join(dir,name))]
  if (id === 'gemini-cli') files.unshift(join(binRoot,'gemini',geminiEntry),...dirs.map(dir=>join(dir,geminiEntry)))
  if (id === 'agy' && win && process.env.LOCALAPPDATA) files.push(join(process.env.LOCALAPPDATA,'agy/bin/agy.exe'))
  if (id === 'ori' || id === 'agy') files.push(join(homedir(),'.local/bin',name))
  return files.find(file=>existsSync(file))
}

export const hasClient = (id:NativeClient) => !!executable(id)

// Keep the running desktop user's real profile, keychain and CLI login.
// Only the working folder is empty. Do not pass Inkrail's .env or other providers' credentials.
export function cliCommand(id:NativeClient, args:string[]): CliCommand {
  const file=executable(id)
  if (!file) throw new AgentFailure('model')
  const env:NodeJS.ProcessEnv = { NO_COLOR:'1', TERM:'dumb', NO_BROWSER:'true' }
  const keys=['PATH','SystemRoot','SystemDrive','WINDIR','PATHEXT','COMSPEC','TEMP','TMP','TMPDIR','LANG','LC_ALL',
    'USER','USERNAME','USERPROFILE','HOME','HOMEPATH','HOMEDRIVE','LOCALAPPDATA','APPDATA','PROGRAMFILES','PROGRAMDATA',
    'XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','XDG_STATE_HOME','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS']
  if (id==='agy'||id==='gemini-cli') keys.push('GEMINI_CLI_HOME','GOOGLE_CLOUD_PROJECT','GOOGLE_CLOUD_LOCATION','GOOGLE_APPLICATION_CREDENTIALS','AGY_ADC_AUTH','AGY_HOME','CLOUDSDK_CONFIG')
  if (id==='ori') keys.push('ORI_HOME','ORI_PROFILE','ORI_CREDENTIAL_STORAGE')
  for (const key of keys) if (process.env[key]) env[key]=process.env[key]
  if (id==='ori') {
    env.ORI_TELEMETRY='0'
    env.ORI_NO_UPDATE_NOTIFIER='1'
    // Ori checks for a newer Codex launcher. Reuse the host's Ori account without
    // changing PATH for the user, running harness setup or modifying Codex config.
    const codex=process.env.INKRAIL_ORI_CODEX_PATH || (win ? join(binRoot,'ori-codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe') : '')
    if (codex && isAbsolute(codex) && existsSync(codex)) env.PATH = dirname(codex)+delimiter+env.PATH
  }
  if (id==='opencode-cli') {
    env.OPENCODE_DISABLE_AUTOUPDATE='1'
    env.OPENCODE_DISABLE_PROJECT_CONFIG='1'
    env.OPENCODE_CONFIG_CONTENT=JSON.stringify({ permission:{'*':'deny'},share:'disabled',autoupdate:false,enabled_providers:['opencode'] })
  }
  const cwd=join(tmpdir(),'inkrail-cli-'+process.pid,id)
  mkdirSync(cwd,{recursive:true,mode:0o700})
  const js=/\.[cm]?js$/i.test(file)
  return { executable:js?process.execPath:file, args:js?[file,...args]:args,env,cwd }
}

export function launchClient(command:CliCommand) {
  const {executable,args,env,cwd}=command
  return spawn(executable,args,{cwd,env,windowsHide:true,stdio:['pipe','pipe','pipe']})
}

export function stopClient(child?:ChildProcess) {
  if (!child || child.exitCode!==null || child.signalCode!==null || !child.pid) return
  child.stdin?.end()
  if (win) {
    const taskkill=join(process.env.SystemRoot || 'C:\\Windows','System32','taskkill.exe')
    spawn(taskkill,['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}).on('error',()=>child.kill())
  } else child.kill('SIGTERM')
}

// Only project the public fields requested by the caller. Do not log CLI output.
export function readCommand<T>(id:NativeClient,args:string[],project:(stdout:string)=>T) {
  return new Promise<T | undefined>(resolve=>{
    const child=launchClient(cliCommand(id,args))
    let output=''
    let stopped=false
    const stop=()=>{stopped=true;clearTimeout(timer);stopClient(child);resolve(undefined)}
    const timer=setTimeout(stop,6500)
    child.stdin.on('error',()=>{})
    child.stdin.end()
    child.stderr.resume()
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',buf=>{
      if(stopped)return
      if(output.length+buf.length>128000)return stop()
      output+=buf
    })
    child.once('error',()=>{clearTimeout(timer);resolve(undefined)})
    child.once('close',code=>{
      clearTimeout(timer)
      if(stopped || code!==0)return resolve(undefined)
      try {resolve(project(output))} catch {resolve(undefined)}
    })
  })
}

export async function statusCommand(id:NativeClient,args:string[],validate:(stdout:string)=>boolean=()=>true) {
  return await readCommand(id,args,validate) === true
}
