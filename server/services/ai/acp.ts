import { createInterface } from 'node:readline'
import type { AgentModel } from '../../../shared/utils/ai-agents'
import { cliCommand, launchClient, stopClient } from './cli-host'
import { AgentFailure, providerFailure } from './errors'
import { modelId } from './catalog'

type GoogleClient = 'gemini-cli' | 'agy'
type Pending = { resolve:(value:any)=>void, reject:(error:AgentFailure)=>void, timer:ReturnType<typeof setTimeout> }

function choices(rows:unknown, field:'value'|'modelId') {
  const out=new Map<string,AgentModel>()
  if(!Array.isArray(rows))return out
  for(const row of rows.flatMap(group=>Array.isArray(group?.options)?group.options:[group])){
    const id=row?.[field]
    if(!modelId.safeParse(id).success || out.has(id))continue
    const name=typeof row.name==='string' && row.name.trim() && row.name.length<=160 ? row.name.trim() : id
    out.set(id,{id,name,task:'text',cost:'account'})
  }
  return out
}

// ACP can expose both independent model/effort selectors and fully qualified
// model IDs. Offer only advertised IDs, and remember which RPC can select each.
export function googleSelection(session:any) {
  const configs=Array.isArray(session.configOptions)?session.configOptions:[]
  const config=configs.find((item:any)=>item?.category==='model'||item?.id==='model')
  const effort=configs.find((item:any)=>item?.category==='thought_level'||item?.id==='thought_level')
  const bases=choices(config?.options,'value')
  const levels=choices(effort?.options,'value')
  const listed=choices(session.models?.availableModels,'modelId')
  const current=session.models?.currentModelId ?? config?.currentValue
  const options=new Map(listed)
  for(const [id,base] of bases){
    // Match an existing entry, never invent a model/level combination.
    let variants=0
    for(const level of levels.values()){
      const variant=listed.get(id+'-'+level.id)
      if(!variant)continue
      variants++
      const effortName=variant.name.match(/\(([^()]+)\)$/)?.[1] || level.name
      variant.variant={modelId:id,modelName:base.name,effort:level.id,effortName}
      if(level.id===effort.currentValue)variant.defaultFor=id
    }
    if(!variants && !listed.has(id))options.set(id,base)
  }
  if(!options.size && modelId.safeParse(current).success){
    options.set(current,{id:current,name:current,task:'text',cost:'account'})
  }
  const models=Array.from(options.values())
  models.sort((a,b)=>Number(b.id===current)-Number(a.id===current))
  if(!models.length)throw new AgentFailure('model')
  return {config:config?.id,bases,listed,models,current,base:config?.currentValue}
}

// One stdio process per worker, one new conversation per batch. Inkrail supplies
// continuity explicitly, so another job can never inherit a previous conversation.
export class GoogleAcp {
  private child?:ReturnType<typeof launchClient>
  private requests=new Map<number,Pending>()
  private sequence=0
  private queue:Promise<unknown>=Promise.resolve()
  private active?:{id:string,text:string}
  private canClose=false
  private cwd=''
  constructor(private readonly id:GoogleClient) {}

  get pid(){return this.child?.pid}

  close(reason=new AgentFailure('network')) {
    const child=this.child
    this.child=undefined
    this.active=undefined
    for(const pending of this.requests.values()){clearTimeout(pending.timer);pending.reject(reason)}
    this.requests.clear()
    stopClient(child)
  }

  private send(message:object) {
    if(!this.child?.stdin.writable)throw new AgentFailure('network')
    this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n')
  }

  private request(method:string,params:object,timeout=20_000) {
    return new Promise<any>((resolve,reject)=>{
      const id=++this.sequence
      const timer=setTimeout(()=>this.close(new AgentFailure('timeout')),timeout)
      this.requests.set(id,{resolve,reject,timer})
      try {this.send({method,params,id})}catch{this.close()}
    })
  }

  private receive(msg:any) {
    if(msg.id!==undefined && msg.method){
      // No files, shell, MCP or interactive tool permissions are exposed.
      if(msg.method==='session/request_permission') this.send({id:msg.id,result:{outcome:{outcome:'cancelled'}}})
      else this.send({id:msg.id,error:{code:-32601,message:'Unsupported client capability'}})
      return
    }
    if(msg.id!==undefined){
      const pending=this.requests.get(msg.id)
      if(!pending)return
      this.requests.delete(msg.id)
      clearTimeout(pending.timer)
      if(msg.error) {
        const reason=msg.error.code===-32000 ? new AgentFailure('auth') : providerFailure(JSON.stringify(msg.error))
        pending.reject(reason)
      } else pending.resolve(msg.result)
      return
    }
    if(msg.method!=='session/update'||!this.active||msg.params?.sessionId!==this.active.id)return
    const u=msg.params.update
    if(u?.sessionUpdate==='agent_message_chunk' && u.content?.type==='text' && typeof u.content.text==='string'){
      this.active.text+=u.content.text
      if(this.active.text.length>2_000_000)this.close(new AgentFailure('format'))
    }
    if(u?.sessionUpdate==='tool_call')this.close(new AgentFailure('format'))
  }

  private async start(){
    if(this.child)return
    const command=cliCommand(this.id,this.id==='agy'
      ? ['acp','--stdio','--sandbox','--disable-telemetry','--include-default-customizations=false']
      : ['--acp','--approval-mode','plan','--extensions','none'])
    this.cwd=command.cwd
    const child=this.child=launchClient(command)
    const lost=()=>{if(this.child===child)this.close()}
    child.once('error',lost)
    child.once('close',lost)
    child.stdin.on('error',lost)
    child.stderr.resume()
    createInterface({input:child.stdout}).on('line',line=>{
      if(this.child!==child||!line.trim())return
      try{this.receive(JSON.parse(line))}catch{this.close(new AgentFailure('format'))}
    })
    const info=await this.request('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'inkrail',version:'1.0.0'}})
    if(info?.protocolVersion!==1)throw new AgentFailure('model')
    this.canClose=!!info.agentCapabilities?.sessionCapabilities?.close
  }

  private session<T>(signal:AbortSignal,run:(id:string,options:ReturnType<typeof googleSelection>)=>Promise<T>) {
    const job=this.queue.then(async()=>{
      signal.throwIfAborted()
      const abort=()=>{
        if(this.active)try{this.send({method:'session/cancel',params:{sessionId:this.active.id}})}catch{}
        this.close(new AgentFailure('timeout'))
      }
      signal.addEventListener('abort',abort,{once:true})
      try {
        await this.start()
        const info=await this.request('session/new',{cwd:this.cwd,mcpServers:[]})
        if(!info?.sessionId || typeof info.sessionId!=='string')throw new AgentFailure('format')
        const result=await run(info.sessionId,googleSelection(info))
        this.active=undefined
        if(this.canClose)await this.request('session/close',{sessionId:info.sessionId},4000).catch(()=>this.close())
        else this.close()
        signal.throwIfAborted()
        return result
      } catch(error){
        this.close()
        signal.throwIfAborted()
        if(error instanceof AgentFailure)throw error
        throw new AgentFailure('network')
      } finally {signal.removeEventListener('abort',abort)}
    })
    this.queue=job.catch(()=>undefined)
    return job
  }

  models(signal=AbortSignal.timeout(22_000)) {
    return this.session(signal,async (_id,options)=>options.models)
  }

  run(model:string,prompt:string,schema:object,signal:AbortSignal){
    return this.session(signal,async(sessionId,options)=>{
      if(model!=='cli-default' && model!==options.current){
        if(options.config && options.bases.has(model)){
          if(model!==options.base)await this.request('session/set_config_option',{sessionId,configId:options.config,value:model})
        }else if(options.listed.has(model)){
          await this.request('session/set_model',{sessionId,modelId:model})
        }else throw new AgentFailure('model')
      }
      this.active={id:sessionId,text:''}
      const text='Return only JSON matching schema.json. Do not use tools, files or commands.\nschema.json = '+JSON.stringify(schema)+'\n\n'+prompt
      const result=await this.request('session/prompt',{sessionId,prompt:[{type:'text',text}]},180_000)
      if(result?.stopReason==='refusal')throw new AgentFailure('refused')
      if(result?.stopReason==='max_tokens')throw new AgentFailure('context')
      if(result?.stopReason!=='end_turn')throw new AgentFailure('network')
      if(!this.active.text.trim())throw new AgentFailure('format')
      return { text:this.active.text, model:model==='cli-default' && modelId.safeParse(options.current).success?String(options.current):model,
        tokens:result.usage?.totalTokens }
    })
  }
}
