import { randomUUID } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { z } from 'zod'
import { createError } from 'h3'
import { appProtocols, validAppPath, type AppDetails } from '../../shared/utils/local-apps'
import { dataRoot, writeAtomic } from './storage'
import { passwordMatches } from '../utils/auth'

const fields = z.object({
  name: z.string().trim().min(1).max(60).regex(/^[^\u0000-\u001f\u007f]+$/),
  port: z.number().int().min(1).max(65535),
  protocol: z.enum(appProtocols),
  path: z.string().trim().max(256).refine(validAppPath),
  starter: z.string().trim().max(1024)
})
const id = z.string().uuid()
const record = fields.extend({ id, revision:id }).strict()
const request = z.discriminatedUnion('action', [
  fields.extend({ action:z.literal('save'), id:id.optional(), revision:id.optional(),
    password:z.string().max(256).optional() }).strict(),
  z.object({action:z.literal('remove'), id, revision:id}).strict()
])
const file = () => join(dataRoot(),'settings','apps.json')
const invalid = (message:string, statusCode=400) => createError({statusCode,statusMessage:message})

export async function registeredApps(): Promise<AppDetails[]> {
  try {
    return record.array().max(256).parse(JSON.parse(await readFile(file(),'utf8')))
  } catch (error:any) {
    if (error?.code === 'ENOENT') return []
    throw invalid('Could not read the saved app list. Check settings/apps.json on the host.',500)
  }
}

// A saved launcher is an existing local file. No pasted commands, remote
// shares, command-line arguments, uploads or programs supplied at start time.
export async function checkedStarter(input:string) {
  const windows = process.platform === 'win32'
  const permitted = (value:string) => {
    if (/[\u0000-\u001f\u007f"<>|]/.test(value)) return false
    if (windows) {
      if (!/^[a-z]:[\\/]/i.test(value) || value.slice(2).includes(':')) return false
      if (/\.(cmd|bat)$/i.test(value) && /[%!^&]/.test(value)) return false
      return /\.(exe|cmd|bat|ps1|js|cjs|mjs)$/i.test(value)
    }
    return /^\/[^/]/.test(value)
  }
  if (!permitted(input)) throw invalid('Enter a full local path to a supported file on the host PC.')
  const path = await realpath(input).catch(() => '')
  if (!path || !permitted(path)) throw invalid('Could not find that local file on the host PC.')
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) throw invalid('Choose a file, not a folder.')
  if (!windows && !/\.[cm]?js$/i.test(path) && !(info.mode & 0o111)) throw invalid('The file must be executable.')
  return path
}

// Serialize edits so two phones saving different entries cannot lose one.
let writing:Promise<void> = Promise.resolve()
export function editApp(input:unknown, reserved:number[]) {
  const change = writing.then(async () => {
    const result = request.safeParse(input)
    if (!result.success) throw invalid('Check the name, port (1-65535) and path. Leave out query strings and commands.')
    const body = result.data
    const rows = await registeredApps()
    const item = rows.find(row => row.id===body.id)
    if (body.id && !item) throw invalid('This app has been removed. Refresh Apps.',404)
    if (item && item.revision !== body.revision) throw invalid('This app changed. Reopen it to get the latest settings.',409)
    if (body.action==='remove') {
      await writeAtomic(file(),JSON.stringify(rows.filter(row => row.id!==body.id),null,2))
      return {id:body.id}
    }
    if (reserved.includes(body.port) || rows.some(row => row.port===body.port && row.id!==body.id)) {
      throw invalid('That port is already saved. Edit its entry instead.',409)
    }
    if (!item && rows.length >= 256) throw invalid('Up to 256 apps can be saved.',409)
    const update = fields.parse(body)
    if (update.protocol==='tcp') update.path='/'
    if (update.starter && update.starter !== item?.starter) {
      if (!body.password || !passwordMatches(body.password)) throw invalid('Confirm the Inkrail owner password to set a startup file.',403)
      update.starter = await checkedStarter(update.starter)
    }
    const saved = { ...update, id:item?.id || randomUUID(), revision:randomUUID() }
    if (item) Object.assign(item,saved)
    else rows.push(saved)
    await writeAtomic(file(),JSON.stringify(rows,null,2))
    return {id:saved.id}
  })
  writing = change.then(()=>{},()=>{})
  return change
}

function program(path:string) {
  const suffix = extname(path).toLowerCase()
  if (['.mjs','.js','.cjs'].includes(suffix)) return { file:process.execPath, args:[path] }
  if (process.platform === 'win32') {
    const system = join(process.env.SystemRoot || 'C:\\Windows','System32')
    if (suffix==='.ps1') return { file:join(system,'WindowsPowerShell','v1.0','powershell.exe'), args:['-NoLogo','-NoProfile','-NonInteractive','-File',path] }
    if (['.cmd','.bat'].includes(suffix)) return { file:join(system,'cmd.exe'), args:['/d','/s','/c','""'+path+'""'], verbatim:true }
  }
  return {file:path, args:[]}
}

export async function launchRegisteredApp(app:AppDetails) {
  if (!app.starter) throw invalid('Add a startup file to this app first.',409)
  const path = await checkedStarter(app.starter)
  if (resolve(path)!==resolve(app.starter)) throw invalid('The startup file moved. Save its new path first.',409)
  const command=program(path)
  // Never pass Inkrail passwords, worker credentials or database configuration
  // to another service. A script can load its own config next to the file.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:PATH|PATHEXT|HOME|USERPROFILE|USERDOMAIN|USERNAME|SYSTEMROOT|WINDIR|TEMP|TMP|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES(?:\(X86\))?|COMSPEC|HOMEDRIVE|HOMEPATH|LANG)$/i.test(key)))
  return new Promise<void>((ok,fail) => {
    const child = spawn(command.file, command.args, {cwd:dirname(path),env,shell:false,stdio:'ignore',
      windowsHide:true,windowsVerbatimArguments:command.verbatim,detached:process.platform!=='win32'})
    child.once('error',()=>fail(invalid('Could not start the saved file. Check its permissions on the host PC.',502)))
    child.once('spawn',()=>{ child.unref(); ok() })
  })
}
