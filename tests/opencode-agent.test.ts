import { afterEach, describe, it, expect, vi } from 'vitest'
import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'
import { freeText } from '../server/services/ai/opencode'

vi.mock('node:child_process',async original=>({
  ...await original<typeof import('node:child_process')>(), spawn:vi.fn()
}))

function setup(kind: 'ok' | 'quota' | 'refusal' | 'cancel') {
  vi.stubEnv('INKRAIL_OPENCODE_PATH',process.execPath)
  vi.stubEnv('OWNER_SESSION_SECRET','server-only')
  vi.stubEnv('OPENCODE_API_KEY','personal-account')
  vi.stubGlobal('fetch', vi.fn(async()=> Response.json({data:[
    {id:'guest',type:'chat',api:{'chat-completions':{}},cost:{text:{input:{price:0},output:{price:0}}}}
  ]})))
  const signal = new AbortController()
  const child=Object.assign(new EventEmitter(),{
    stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),
    kill:vi.fn(()=>{queueMicrotask(()=>child.emit('close',1));return true})
  })
  const writes:string[]=[]
  child.stdin.on('data',buf => writes.push(buf.toString()))
  child.stdin.once('end',()=>{
    if(kind==='quota') child.stderr.write('level=ERROR message="stream error" error.error="AI_APICallError: Free usage limit reached. https://opencode.ai/?utm_medium=refusal&utm_campaign=free-limit"\n')
    if(kind==='refusal') child.stdout.write(JSON.stringify({type:'error',error:{message:'Content policy refusal. https://opencode.ai/?source=quota'}})+'\n')
    if(kind==='cancel') signal.abort()
    if(kind==='ok'){
      child.stdout.write(JSON.stringify({type:'text',part:{text:'{"ok":true}'}})+'\n')
      child.stdout.write(JSON.stringify({type:'step_finish',part:{tokens:{total:251}}})+'\n')
      child.stdout.end()
      child.stderr.end()
      setImmediate(()=>child.emit('close',0))
    }
  })
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>)
  return {child, writes, run:()=>freeText('guest','private prompt',{type:'object'},signal.signal)}
}
afterEach(()=>{vi.clearAllMocks(); vi.unstubAllGlobals();vi.unstubAllEnvs()})

describe('OpenCode free route',()=>{
  it('uses the official isolated CLI with tools disabled and the prompt on stdin',async()=>{
    const {writes,run}=setup('ok')
    await expect(run()).resolves.toEqual({model:'guest',text:'{"ok":true}',tokens:251})
    expect(writes.join('')).toContain('private prompt')
    const [bin,args,opts]=vi.mocked(spawn).mock.calls[0] as unknown as [string,string[],{env:Record<string,string>}]
    expect(bin).toBe(process.execPath)
    expect(args).toContain('opencode/guest')
    expect(args).toContain('--pure')
    expect(args.join(' ')).not.toContain('private prompt')
    expect(opts.env.OWNER_SESSION_SECRET).toBeUndefined()
    expect(opts.env.OPENCODE_API_KEY).toBeUndefined()
    expect(JSON.parse(opts.env.OPENCODE_CONFIG_CONTENT).permission).toEqual({'*':'deny'})
  })
  it('stops on the CLI quota event so the next provider can run immediately',async()=>{
    const {child,run}=setup('quota')
    await expect(run()).rejects.toMatchObject({issue:'quota'})
    expect(child.kill).toHaveBeenCalledOnce()
  })
  it('still stops on an actual provider refusal',async()=>{
    const {run}=setup('refusal')
    await expect(run()).rejects.toMatchObject({issue:'refused'})
  })
  it('cancels a running CLI without retry',async()=>{
    const {child,run}=setup('cancel')
    await expect(run()).rejects.toMatchObject({name:'AbortError'})
    expect(child.kill).toHaveBeenCalledOnce()
  })
})
