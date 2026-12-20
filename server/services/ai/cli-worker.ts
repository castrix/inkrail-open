import { CodexAppServer } from '../codex-app-server'
import type { AgentModel, NativeClient } from '../../../shared/utils/ai-agents'
import { cliCommand } from './cli-host'
import { signedIn } from './cli-login'
import { GoogleAcp } from './acp'
import { apiModels } from './catalog'
import { AgentFailure, providerFailure } from './errors'
import { openCodeText } from './opencode'

function oriServer(model:string) {
  const command=cliCommand('ori',['codex','--model',model,'--','app-server','--listen','stdio://',
    '--disable','shell_tool','-c','memories.use_memories=false','-c','memories.generate_memories=false'])
  return { model, cwd:command.cwd, client:new CodexAppServer({...command,ori:true,requestTimeoutMs:25_000,turnTimeoutMs:180_000}) }
}

export async function cliModels(id:NativeClient) {
  if(id==='agy'||id==='gemini-cli'){
    const cli=new GoogleAcp(id)
    try{return await cli.models()}finally{cli.close()}
  }
  if(!await signedIn(id))throw new AgentFailure('auth')
  const models=await apiModels(id==='ori'?'openrouter':'opencode','')
  return models.filter(m=>m.task==='text')
}

export class CliWorkers {
  private google={agy:new GoogleAcp('agy'),'gemini-cli':new GoogleAcp('gemini-cli')}
  private ori?:ReturnType<typeof oriServer>
  private timer?:ReturnType<typeof setTimeout>

  close(){
    clearTimeout(this.timer)
    this.ori?.client.close()
    this.ori=undefined
    for(const client of Object.values(this.google))client.close()
  }

  async run(id:NativeClient,model:string,cost:AgentModel['cost'],prompt:string,schema:object,signal:AbortSignal){
    clearTimeout(this.timer)
    try {
      signal.throwIfAborted()
      if(id==='agy'||id==='gemini-cli') return await this.google[id].run(model,prompt,schema,signal)
      if(id==='opencode-cli'){
        if(!await signedIn(id))throw new AgentFailure('auth')
        return await openCodeText(model,prompt,schema,signal,true)
      }
      if(cost==='free'){
        const active=(await apiModels('openrouter','')).find(m=>m.id===model && m.task==='text')
        if(!active || active.cost!=='free')throw new AgentFailure('pricing')
      }
      if(!this.ori || this.ori.model!==model){
        this.ori?.client.close()
        if(!await signedIn('ori'))throw new AgentFailure('auth')
        this.ori=oriServer(model)
      }
      const server=this.ori
      try {
        const result=await server.client.run({cwd:server.cwd,prompt,model,outputSchema:schema,signal,
          sandbox:'read-only',allowFallback:true,idleTimeoutMs:120_000})
        return {text:result.text,model:result.model||model,tokens:result.tokens}
      }catch(error){
        server.client.close()
        if(this.ori===server)this.ori=undefined
        throw error
      }
    } catch(error) {
      signal.throwIfAborted()
      throw providerFailure(error)
    } finally {
      this.timer=setTimeout(()=>this.close(),5*60_000).unref()
    }
  }
}

export const cliWorkers=new CliWorkers()

// Settings test requests must not reconfigure or interrupt a live worker.
export async function probeClient(id:NativeClient,model:AgentModel,prompt:string,schema:object,signal:AbortSignal){
  const clients=new CliWorkers()
  try{return (await clients.run(id,model.id,model.cost,prompt,schema,signal)).text}
  finally{clients.close()}
}
