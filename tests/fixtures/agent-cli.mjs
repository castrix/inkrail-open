import {createInterface} from 'node:readline'
import {basename} from 'node:path'
import assert from 'node:assert/strict'

const ori=basename(process.cwd())==='ori'
assert.ok(process.env.USERPROFILE || process.env.HOME)
assert.equal(process.env.OWNER_SESSION_SECRET,undefined)
assert.equal(process.env.INKRAIL_AI_TEST,undefined)
assert.equal(process.env.OPENROUTER_API_KEY,undefined)
const send=obj=>process.stdout.write(JSON.stringify(obj)+'\n')
if(process.argv[2]==='usage'){
  assert.equal(process.argv[3],'--json')
  send({status:'SUCCESS',command:{data:{groups:[{name:'Gemini Models',buckets:[
    {window:'weekly',remaining_fraction:0.9891999959945679,reset_time:'2026-12-27T07:25:49Z'}
  ]}]}}})
  process.exit(0)
}
if(process.argv[2]==='login'&&process.argv[3]==='--status')process.exit(0)
if(process.argv[2]==='auth'){send({ok:true,data:{authenticated:true}});process.exit(0)}
if(ori){
  assert.equal(process.argv[2],'codex')
  assert.ok(process.argv.includes('app-server'))
  assert.ok(process.argv.includes('shell_tool'))
}else assert.ok(process.argv.includes('acp')||process.argv.includes('--acp'))
let n=0,session='',model=''
for await(const line of createInterface({input:process.stdin})){
  const {id,method,params}=JSON.parse(line)
  const reply=result=>send({id,result,jsonrpc:'2.0'})
  const emit=(method,params)=>send({method,params,jsonrpc:'2.0'})
  if(method==='initialize')reply(ori?{}:{protocolVersion:1,agentCapabilities:{sessionCapabilities:{close:{}}}})
  if(method==='thread/start'||method==='session/new'){
    assert.equal(session,'')
    session='batch-'+(++n)
    model='gemini-flash'
    if(ori){
      assert.equal(params.ephemeral,true)
      assert.equal(params.sandbox,'read-only')
      assert.equal(params.config['features.shell_tool'],false)
      reply({thread:{id:session,modelProvider:params.model==='test/wrong'?'openai':'openrouter'},model:params.model})
    }else{
      assert.deepEqual(params.mcpServers,[])
      reply({sessionId:session,configOptions:[{category:'model',id:'pick-model',currentValue:model,options:[
        {value:model,name:'Gemini Flash'},{value:'gemini-pro',name:'Gemini Pro'}
      ]},{category:'thought_level',id:'effort',currentValue:'adapt',options:[{value:'adapt'},{value:'fast'}]}],
      models:{currentModelId:model+'-adapt',availableModels:[
        {modelId:model+'-adapt',name:'Gemini Flash (Adaptive)'},
        {modelId:model+'-fast',name:'Gemini Flash (Fast)'},
        {modelId:'new-preview-77',name:'New preview'}
      ]}})
    }
  }
  if(method==='session/set_config_option'){
    assert.equal(params.configId,'pick-model')
    assert.ok(['gemini-flash','gemini-pro'].includes(params.value))
    model=params.value
    reply({})
  }
  if(method==='session/set_model'){
    assert.ok(['gemini-flash-adapt','gemini-flash-fast','new-preview-77'].includes(params.modelId))
    model=params.modelId
    reply({})
  }
  if(method==='session/prompt'||method==='turn/start'){
    assert.equal(params.sessionId||params.threadId,session)
    const text=ori?params.input[0].text:params.prompt[0].text
    if(text.endsWith('wait'))continue
    if(text.endsWith('out-of-quota')){send({id,error:{code:429,message:'Quota exceeded'}});continue}
    if(text.endsWith('refusal')){reply({stopReason:'refusal'});continue}
    const output=JSON.stringify(text.includes('connection test')?{ok:true}:{pid:process.pid,session,model:ori?process.argv[4]:model,ok:true})
    if(ori){
      const turn={id:session+'-turn',status:'completed'}
      reply({turn})
      emit('thread/tokenUsage/updated',{threadId:session,turnId:turn.id,tokenUsage:{total:{totalTokens:213}}})
      emit('item/completed',{threadId:session,item:{type:'agentMessage',text:output}})
      emit('turn/completed',{threadId:session,turn})
    }else{
      const delta=(sessionId,t)=>emit('session/update',{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:t}}})
      delta('other-session','do not include')
      delta(session,output.slice(0,9))
      delta(session,output.slice(9))
      reply({stopReason:'end_turn',usage:{totalTokens:147}})
    }
  }
  if(method==='thread/unsubscribe'||method==='session/close'){session='';reply({})}
}
