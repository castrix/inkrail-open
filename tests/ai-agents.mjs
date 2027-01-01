// node --import tsx --test tests/ai-agents.mjs
// Use real worker settings and transport code with no external accounts.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
import { CodexAppServer, codexWorker } from '../server/services/codex-app-server.ts'
import { agentAction, agentSettings, changeAgents } from '../server/services/ai/settings.ts'
import { providerFailure } from '../server/services/ai/errors.ts'
import { available, blockedAgentJobs, providerKey, recordAttempt, routerState, saveProvider, updatePlan } from '../server/services/ai/state.ts'
import { routeText } from '../server/services/ai/router.ts'
import { routeImages } from '../server/services/ai/images.ts'
import { finishBrowser } from '../server/services/ai/browser-login.ts'
import { usageReport, codexMeter, openRouterMeter, antigravityMeter, openCodeMeter } from '../server/services/ai/usage.ts'
import { CliWorkers, cliWorkers } from '../server/services/ai/cli-worker.ts'
import { cliCommand } from '../server/services/ai/cli-host.ts'
import { googleSelection, GoogleAcp } from '../server/services/ai/acp.ts'
import { resolve } from 'node:path'

const key = 'example-secret-' + randomUUID()
const model = { id: 'openrouter/free', name: 'Free', task: 'text', cost: 'free', structured: true }
const schema = { type: 'object', additionalProperties: false, properties: { ok: { type: 'boolean' } }, required: ['ok'] }
const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers })
const reply = (value = '{"ok":true}') => json({ model: 'real/model:free', choices: [{ message: { content: value } }] })
const gemini = (text = '{"ok":true}') => json({ candidates: [{ content: { parts: [{ text: 'thought', thought: true }, { text }] } }] })
const run = (options = {}) => routeText({ cwd: process.env.DATA_DIR, prompt: 'Private text', model:'host-model', effort:'low',
  signal: new AbortController().signal, schema, ...options })
const find = id => routerState().providers.find(p => p.id === id)
const connect = (id = 'openrouter', art = '') => saveProvider(routerState().revision, id,
  id === 'openrouter' ? model : { ...model, id: 'gemini-flash', cost: 'account' }, art, key)

test('usage only projects known counters and includes local attempts beyond the last 40 events',async t=>{
  const limits = {primary:{usedPercent:0,windowDurationMins:300,resetsAt:1900000000}, secondary:{usedPercent:70,windowDurationMins:10080}}
  const read = t.mock.method(CodexAppServer.prototype,'rateLimits',async()=>({rateLimitsByLimitId:{codex:limits},credits:{id:key}}))
  connect()
  let calls=0
  global.fetch=async (url,options)=>{
    assert.equal(url,'https://openrouter.ai/api/v1/key')
    assert.equal(options.headers.authorization,'Bearer '+key)
    calls++
    return json({data:{usage_daily:0,limit_remaining:0,limit:10,label:key}})
  }
  const profile=find('openrouter')
  for(let n=0;n<46;n++)recordAttempt(profile,n%2?'text':'image',model.id,n===0?'format':null)
  const local=await usageReport(false)
  assert.equal(local.usage.codex.meter,undefined)
  assert.equal(calls,0)
  const report=await usageReport(true,true)
  assert.equal(report.usage.openrouter.attempts,46)
  assert.equal(report.usage.openrouter.failed,1)
  assert.equal(report.usage.openrouter.art,23)
  assert.equal(report.usage.openrouter.hourly.reduce((a,b)=>a+b),46)
  assert.equal(report.usage.openrouter.tokens,null)
  assert.deepEqual(report.usage.openrouter.meter,{kind:'key',today:0,limit:10,remaining:0})
  assert.deepEqual(report.usage.codex.meter.windows,[{minutes:300,used:0,reset:1900000000000},{minutes:10080,used:70,reset:null}])
  assert.ok(!JSON.stringify(report).includes(key))
  await usageReport(true)
  assert.equal(calls,1)
  assert.equal(read.mock.callCount(),1)
  assert.equal(codexMeter({rateLimits:{primary:{usedPercent:null}}}),undefined)
  assert.equal(openRouterMeter({data:{label:key,limit_remaining:null}}),undefined)
  global.fetch=async()=>{throw new Error(key)}
  assert.equal((await usageReport(true,true)).usage.openrouter.meter,undefined)
  assert.equal(find('openrouter').holds.text,undefined)
})

test.beforeEach(async t => {
  const dir = await mkdtemp(join(tmpdir(), 'inkrail-router-'))
  process.env.DATA_DIR = dir
  process.env.INKRAIL_AI_SECRET = randomUUID()
  for (const name of ['INKRAIL_AGY_PATH','INKRAIL_GEMINI_CLI_PATH','INKRAIL_ORI_PATH','INKRAIL_OPENCODE_PATH']) {
    process.env[name] = join(dir,'no-such-cli')
  }
  const original = global.fetch
  global.fetch = () => { throw new Error('No real fetch allowed') }
  t.mock.method(CodexAppServer.prototype, 'signedIn', async () => true)
  t.after(async () => {
    global.fetch = original
    cliWorkers.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
  })
})

test('Antigravity and OpenCode Go show provider windows, never unrelated groups, CLI payloads or keys',async t=>{
  t.mock.method(CodexAppServer.prototype,'rateLimits',async()=>({}))
  process.env.INKRAIL_AGY_PATH=resolve('tests/fixtures/agent-cli.mjs')
  saveProvider(0,'gemini',{...model,id:'gemini-4-hydrogen',cost:'account'},'','','agy')
  saveProvider(1,'opencode',{...model,id:'paid',cost:'metered'},'',key)
  let calls=0
  global.fetch=async(url,options)=>{
    assert.equal(url,'https://opencode.ai/inference/go/v1/usage')
    assert.equal(options.headers.authorization,'Bearer '+key)
    calls++
    return json({usage:{rolling:{percent:0,resetsAt:'invalid'},weekly:{percent:100,resetsAt:'2026-12-28T00:00:00Z'},monthly:{percent:37}},private:key})
  }
  const local=await usageReport(false)
  assert.equal(local.usage.gemini.meter,undefined)
  assert.equal(calls,0)
  const result=await usageReport(true,true)
  assert.equal(calls,1)
  assert.deepEqual(result.usage.gemini.meter.windows,[{minutes:10080,used:1.1,reset:Date.parse('2026-12-27T07:25:49Z')}])
  assert.deepEqual(result.usage.opencode.meter.windows,[
    {minutes:300,used:0,reset:null},{minutes:10080,used:100,reset:Date.parse('2026-12-28T00:00:00Z')},
    {minutes:null,period:'monthly',used:37,reset:null}
  ])
  assert.ok(!JSON.stringify(result).includes(key))
  assert.ok(!JSON.stringify(result).includes('remaining_fraction'))
  assert.equal(openCodeMeter({usage:{monthly:{percent:101},weekly:{percent:null}}}),undefined)
  const groups=[{name:'Other',buckets:[{remaining_fraction:0}]},{name:'Gemini Models',buckets:[{remaining_fraction:1},{remaining_fraction:-1}]}]
  const data={status:'SUCCESS',command:{data:{groups}}}
  assert.deepEqual(antigravityMeter(data,'gemini-flash').windows,[{minutes:null,used:0,reset:null}])
  assert.equal(antigravityMeter(data,'unknown'),undefined)
  assert.equal(antigravityMeter({...data,status:'ERROR'},'gemini'),undefined)
  global.fetch=async()=>json({error:'not on Go'},403)
  assert.equal((await usageReport(true,true)).usage.opencode.meter,undefined)
  assert.deepEqual(find('opencode').holds,{})
})

test('v2 settings retain existing counters, expire old activity and add token totals without changing routes',async()=>{
  connect()
  const route=find('openrouter')
  const minute=Math.floor(Date.now()/60000)
  const db=new DatabaseSync(join(process.env.DATA_DIR,'settings','ai-agents.sqlite'))
  try {
    db.exec('DROP TABLE token_minute; PRAGMA user_version=2')
    const add=db.prepare('INSERT INTO usage_minute VALUES (?,?,?,?,?,?)')
    add.run(minute-1442,'openrouter',7,3,2,(minute-1442)*60000)
    add.run(minute-120,'openrouter',3,1,2,(minute-120)*60000)
    add.run(minute-30,'openrouter',2,0,0,(minute-30)*60000)
  } finally { db.close() }
  const first=(await usageReport(false)).usage.openrouter
  assert.equal(first.attempts,5)
  assert.equal(first.tokens,null)
  assert.equal(first.art,2)
  assert.equal(first.failed,1)
  assert.deepEqual(first.hourly.slice(-3),[3,0,2])
  recordAttempt(route,'text',model.id,null,0,318)
  const next=(await usageReport(false)).usage.openrouter
  assert.equal(next.tokens,318)
  assert.equal(next.measured,1)
  assert.equal(next.attempts,6)
  assert.equal(routerState().revision,1)
  assert.equal(providerKey(find('openrouter')),key)
})

test('worker tokens come from responses only and local history survives a disconnect',async()=>{
  connect()
  updatePlan(1,providers=>{ providers.find(p=>p.id==='codex').enabled=false })
  global.fetch=async()=>json({model:'real/model:free',usage:{total_tokens:543},choices:[{message:{content:'{"ok":true}'}}]})
  await run()
  const route=find('openrouter')
  recordAttempt(route,'text',model.id,null,0,-12)
  recordAttempt(route,'text',model.id,null,0,'567')
  await changeAgents({action:'disconnect',provider:'openrouter',revision:2},true)
  const stats=(await usageReport(false)).usage.openrouter
  assert.equal(stats.attempts,3)
  assert.equal(stats.tokens,543)
  assert.equal(stats.measured,1)
  assert.equal(stats.hourly.length,24)
  assert.equal(stats.hourly.reduce((a,b)=>a+b),3)
  assert.equal(stats.meter,undefined)
})

test('model discovery combines both ACP catalogs without guessing effort levels or dropping unrelated models',()=>{
  const config={category:'model',id:'client-model',currentValue:'orbit',options:[
    {group:'now',options:[{value:'orbit',name:'Orbit'},{value:'alternate'}]},
    {value:'bad id'},null
  ]}
  const effort={category:'thought_level',currentValue:'custom',options:[{value:'custom'},{value:'not-sold'}]}
  const raw={configOptions:[config,effort],models:{currentModelId:'orbit-custom',availableModels:[
    {modelId:'orbit-compact'},{modelId:'orbit-custom'},{modelId:'orbit-compact'}, {modelId:'extra-42'},
    {modelId:'extra 13'}, {modelId:'alternate'}
  ]}}
  const list=googleSelection(raw).models
  assert.deepEqual(list.map(m=>m.id),['orbit-custom','orbit-compact','extra-42','alternate'])
  assert.equal(list[0].defaultFor,'orbit')
  assert.equal(list[1].defaultFor,undefined)
  assert.deepEqual(googleSelection({configOptions:[config]}).models.map(m=>m.id),['orbit','alternate'])
  assert.deepEqual(googleSelection({models:{currentModelId:'new-provider-model'}}).models.map(m=>m.id),['new-provider-model'])
  assert.throws(()=>googleSelection({}),{issue:'model'})
})

test('workers send the chosen full model ID, still accept saved base IDs and reject stale variants',async()=>{
  process.env.INKRAIL_AGY_PATH=resolve('tests/fixtures/agent-cli.mjs')
  const acp=new GoogleAcp('agy')
  try {
    const {models}=await changeAgents({action:'models',provider:'gemini',client:'agy'},true)
    assert.deepEqual(models.map(m=>m.id),['gemini-flash-adapt','gemini-flash-fast','new-preview-77','gemini-pro'])
    assert.equal(models[0].defaultFor,'gemini-flash')
    const call=id=>acp.run(id,'no source data',schema,AbortSignal.timeout(8000))
    for(const id of ['gemini-flash-fast','new-preview-77','gemini-pro','gemini-flash']){
      assert.equal(JSON.parse((await call(id)).text).model,id)
    }
    await assert.rejects(call('unlisted-option'),{issue:'model'})
  } finally { acp.close() }
})

test('Gemini API follows all catalog pages, discovering newly named models by their capabilities',async()=>{
  let page=0
  global.fetch=async url=>{
    assert.equal(new URL(url).searchParams.get('pageToken'),page?String(page):null)
    page++
    return json({models:[
      {name:'models/new-name-'+page,supportedGenerationMethods:['generateContent'],outputModalities:['TEXT']},
      {name:'models/image-provider',supportedGenerationMethods:['generateContent'],outputModalities:['IMAGE']},
      {name:'models/other',supportedGenerationMethods:['generateContent'],outputModalities:['AUDIO']},
      {name:'models/embeddings',supportedGenerationMethods:['embedContent']}
    ],nextPageToken:page<6?String(page):''})
  }
  const {models}=await changeAgents({action:'models',provider:'gemini',key},true)
  assert.equal(page,6)
  assert.equal(models.filter(m=>m.task==='text').length,6)
  assert.deepEqual(models.filter(m=>m.task==='image').map(m=>m.id),['image-provider'])
  global.fetch=async()=>json({models:[],nextPageToken:'repeat'})
  await assert.rejects(changeAgents({action:'models',provider:'gemini',key},true))
})

test('host clients reuse the signed-in profile and one process across fresh sessions',async()=>{
  const file=resolve('tests/fixtures/agent-cli.mjs')
  process.env.INKRAIL_AGY_PATH=file
  process.env.INKRAIL_GEMINI_CLI_PATH=file
  process.env.INKRAIL_ORI_PATH=file
  for (const id of ['agy','gemini-cli','ori']) {
    const cmd=cliCommand(id,[])
    assert.equal(cmd.env.USERPROFILE || cmd.env.HOME,process.env.USERPROFILE || process.env.HOME)
    assert.equal(cmd.env.INKRAIL_AI_SECRET,undefined)
    assert.equal(cmd.env.OPENROUTER_API_KEY,undefined)
    const expected=id==='ori'?'vendor/model':'gemini-pro'
    const call=async prompt=>{
      const result=await cliWorkers.run(id,expected,'account',prompt,schema,AbortSignal.timeout(9000))
      assert.equal(result.tokens,id==='ori'?213:147)
      return JSON.parse(result.text)
    }
    const first=await call('first')
    const second=await call('second')
    assert.equal(first.pid,second.pid)
    assert.notEqual(first.session,second.session)
    assert.equal(first.model,expected)
    await assert.rejects(call('out-of-quota'),{issue:'quota'})
    assert.notEqual((await call('recovered')).pid,first.pid)
  }
  await assert.rejects(cliWorkers.run('ori','test/wrong','account','prompt',schema,AbortSignal.timeout(5000)),{issue:'model'})
})

test('CLI sign-in accepts one Google code on stdin and skips login if a host session exists',async()=>{
  const file=join(process.env.DATA_DIR,'fake-login.mjs')
  process.env.INKRAIL_AGY_PATH=file
  await writeFile(file,[
    "import {existsSync,writeFileSync} from 'node:fs'",
    "const active=new URL('./connected',import.meta.url)",
    "if(process.argv[3]==='--status')process.exit(existsSync(active)?0:1)",
    "if(process.argv.includes('one-time-value') || existsSync(active))process.exit(2)",
    "console.log('https://accounts.google.com/o/oauth2/auth?code_challenge=example&code_challenge_method=S256')",
    "let v='';for await (const buf of process.stdin)v+=buf",
    "if(v.trim()!=='one-time-value')process.exit(3)",
    "writeFileSync(active,'ok')"
  ].join('\n'))
  const start=()=>changeAgents({action:'start-cli',client:'agy'},true)
  const ticket=await start()
  assert.equal(ticket.state,'waiting')
  assert.equal(new URL(ticket.url).origin,'https://accounts.google.com')
  await assert.rejects(start(),{statusCode:409})
  const submit={action:'submit-cli',code:'one-time-value',id:ticket.id}
  await assert.rejects(changeAgents(submit,false),{statusCode:403})
  await changeAgents(submit,true)
  await assert.rejects(changeAgents(submit,true),{statusCode:410})
  let status
  for(let n=0;n<80;n++){
    status=await changeAgents({action:'check-cli',id:ticket.id},true)
    if(status.state!=='waiting')break
    await new Promise(resolve=>setTimeout(resolve,80))
  }
  assert.equal(status.state,'connected')
  assert.deepEqual(await start(),{state:'connected'})
  assert.equal(routerState().revision,0)
})

test('host session settings store no login, preserve consent and fail over the original batch',async t=>{
  process.env.INKRAIL_AGY_PATH=resolve('tests/fixtures/agent-cli.mjs')
  const change={action:'connect',provider:'gemini',client:'agy',revision:0,model:'gemini-pro',imageModel:'',allowMetered:true}
  await assert.rejects(changeAgents({...change,key},true),{issue:'auth'})
  await assert.rejects(changeAgents({...change,provider:'openrouter'},true),{issue:'auth'})
  await assert.rejects(changeAgents({...change,allowMetered:false},true),{statusCode:400})
  await assert.rejects(changeAgents(change,false),{statusCode:403})
  await assert.rejects(changeAgents({action:'start-cli',client:'ori'},false),{statusCode:403})
  assert.equal(agentAction.safeParse({action:'submit-cli',id:randomUUID(),code:'1234\nsecond'}).success,false)
  const saved=await changeAgents(change,true)
  assert.equal(saved.providers.find(p=>p.id==='gemini').connected,true)
  assert.equal(find('gemini').secret,undefined)
  updatePlan(1,providers=>providers.reverse())
  const codex=t.mock.method(codexWorker,'run',async()=>({text:'{"ok":true}'}))
  const result=await run({prompt:'chapter #4 • locked terms • previous text • out-of-quota'})
  assert.equal(codex.mock.calls[0].arguments[0].prompt,'chapter #4 • locked terms • previous text • out-of-quota')
  assert.equal(result.identity.provider,'codex-cli')
  assert.equal(find('gemini').holds.text.issue,'quota')
})

test('a canceled or refused Google CLI turn does not fall through to another provider',async()=>{
  process.env.INKRAIL_AGY_PATH=resolve('tests/fixtures/agent-cli.mjs')
  const clients=new CliWorkers()
  try{
    await assert.rejects(clients.run('agy','gemini-flash','account','refusal',schema,AbortSignal.timeout(5000)),{issue:'refused'})
    const controller=new AbortController()
    const pending=clients.run('agy','gemini-flash','account','wait',schema,controller.signal)
    setTimeout(()=>controller.abort(),200)
    await assert.rejects(pending,{name:'AbortError'})
  } finally{clients.close()}
})

test('CLI-only hosts work without setup, provider API calls or an encryption key', async t => {
  delete process.env.INKRAIL_AI_SECRET
  delete process.env.OWNER_SESSION_SECRET
  const cli = t.mock.method(codexWorker, 'run', async () => ({ text: '{"ok":true}' }))
  assert.deepEqual((await run()).identity, { provider: 'codex-cli', model: 'host-model' })
  assert.equal(cli.mock.calls[0].arguments[0].allowFallback, false)
  assert.equal(cli.mock.calls[0].arguments[0].effort, 'low')
  assert.deepEqual((await agentSettings(true)).providers.map(p => p.connected), [true, false, false, false])
})

test('the wizard validates the chosen model before storing an encrypted key and never returns it', async () => {
  const request = { action:'connect', provider:'openrouter', revision:0, model:model.id, imageModel:'', allowMetered:false, key }
  const calls = []
  global.fetch = async (url, config) => {
    calls.push({url, config})
    if (url.endsWith('/images/models')) return json({data:[]})
    if (url.endsWith('/models')) return json({data:[
      {id:model.id,architecture:{output_modalities:['text']},pricing:{prompt:'0',completion:'0'}},
      {id:'metered',architecture:{output_modalities:['text']},pricing:{prompt:'1',completion:'2'}}
    ]})
    if (config.headers.authorization !== 'Bearer ' + key) return json({ error:{message:'invalid API key ' + key} },401)
    return reply()
  }
  assert.equal(agentAction.safeParse({...request,endpoint:'https://elsewhere.invalid'}).success, false)
  assert.equal(agentAction.safeParse({action:'order',providers:['codex','gemini','codex','opencode'],revision:0}).success,false)
  await assert.rejects(changeAgents(request, false), {statusCode:403})
  assert.equal(calls.length,0)
  await assert.rejects(changeAgents({...request,model:'metered'},true),/charges/)
  await assert.rejects(changeAgents({...request,model:'missing'},true),/no longer available/)
  const result = await changeAgents(request,true)
  assert.equal(result.revision,1)
  assert.ok(!JSON.stringify(result).includes(key))
  assert.ok(!JSON.stringify(result).includes(find('openrouter').secret))
  assert.ok(!calls.some(c=>c.url.includes(key)))
  const probe = JSON.parse(calls.at(-1).config.body)
  assert.equal(probe.response_format.json_schema.strict,true)
  assert.deepEqual(probe.provider.max_price,{prompt:0,completion:0,request:0})
  assert.equal(providerKey(find('openrouter')),key)
  const bytes = await readFile(join(process.env.DATA_DIR,'settings','ai-agents.sqlite'))
  assert.equal(bytes.includes(Buffer.from(key)),false)
  await assert.rejects(changeAgents({...request,revision:1,key:'wrong-test-secret'},true),
    e=>e.issue==='auth' && !e.message.includes(key))
  assert.equal(providerKey(find('openrouter')),key)
  assert.equal(routerState().revision,1)
  await assert.rejects(changeAgents(request,true),{statusCode:409})
  await changeAgents({...request,key:undefined,revision:1},true)
  await changeAgents({action:'disconnect',provider:'openrouter',revision:2},true)
  assert.equal(find('openrouter').secret,undefined)
  assert.equal(find('openrouter').enabled,false)
})

test('device sign-in is explicit, one at a time and cancellable',async t=>{
  let finish
  t.mock.method(CodexAppServer.prototype,'signedIn',async()=>false)
  t.mock.method(CodexAppServer.prototype,'startLogin',async fn=>{
    finish=fn
    return {type:'chatgptDeviceCode',loginId:'opaque',verificationUrl:'https://auth.openai.com/codex/device',userCode:'EXAMPLE'}
  })
  const cancel=t.mock.method(CodexAppServer.prototype,'cancelLogin',async()=>{})
  const device=await changeAgents({action:'login'},true)
  assert.equal(device.code,'EXAMPLE')
  await assert.rejects(changeAgents({action:'login'},true),{statusCode:409})
  await assert.rejects(changeAgents({action:'check-login',id:randomUUID()},true),{statusCode:410})
  assert.equal((await changeAgents({action:'check-login',id:device.id},true)).state,'waiting')
  finish('opaque',true)
  assert.equal((await changeAgents({action:'check-login',id:device.id},true)).state,'connected')
  const next=await changeAgents({action:'login'},true)
  await changeAgents({action:'cancel-login',id:next.id},true)
  assert.equal(cancel.mock.callCount(),1)
})

test('browser sign-in checks the origin and PKCE state, keeps keys server-side and consumes the ticket', async () => {
  const start={action:'authorize',provider:'openrouter'}
  const origin='http://127.0.0.1:4010'
  await assert.rejects(changeAgents(start,false,origin),{statusCode:403})
  const flow=await changeAgents(start,true,origin)
  const args=new URL(flow.url).searchParams
  assert.equal(args.get('callback_url'),origin+'/api/settings/ai-agents')
  assert.equal(args.get('code_challenge_method'),'S256')
  const state=args.get('state')
  assert.ok(state && !flow.url.includes(flow.id))
  assert.equal(await finishBrowser('http://localhost',state,'example'),false)
  assert.equal(await finishBrowser(origin,'invalid','example'),false)
  let matched=false
  global.fetch=async (url,config)=>{
    if (url.endsWith('/auth/keys')){
      const {createHash}=await import('node:crypto')
      matched=createHash('sha256').update(JSON.parse(config.body).code_verifier).digest('base64url')===args.get('code_challenge')
      return json({key})
    }
    if(url.endsWith('/images/models'))return json({data:[]})
    if(url.endsWith('/models'))return json({data:[{id:model.id,architecture:{output_modalities:['text']},pricing:{prompt:0,completion:0}}]})
    return config.headers.authorization==='Bearer '+key ? reply():json({error:{}},401)
  }
  assert.equal(await finishBrowser(origin,state,'example'),true)
  assert.ok(matched)
  assert.equal(await finishBrowser(origin,state,'replay'),false)
  assert.deepEqual(await changeAgents({action:'check-browser',id:flow.id},true),{state:'connected'})
  await assert.rejects(changeAgents({action:'models',provider:'gemini',ticket:flow.id},true),{statusCode:410})
  const settings=await changeAgents({action:'connect',provider:'openrouter',ticket:flow.id,model:model.id,imageModel:'',revision:0,allowMetered:false},true)
  assert.equal(find('openrouter').method,'browser')
  assert.ok(!JSON.stringify(settings).includes(key))
  await assert.rejects(changeAgents({action:'models',provider:'openrouter',ticket:flow.id},true),{statusCode:410})
})

test('Google OAuth uses an offline refresh token and a project header for the Gemini worker', async t=>{
  const env={INKRAIL_GOOGLE_CLIENT_ID:'demo',INKRAIL_GOOGLE_CLIENT_SECRET:randomUUID(),INKRAIL_GOOGLE_PROJECT:'example'}
  Object.assign(process.env,env)
  t.after(()=>{for(const name of Object.keys(env))delete process.env[name]})
  const origin='http://localhost:4010'
  const flow=await changeAgents({action:'authorize',provider:'gemini'},true,origin)
  const query=new URL(flow.url).searchParams
  const access=randomUUID()
  global.fetch=async(url,config)=>{
    if(url==='https://oauth2.googleapis.com/token'){
      if(config.body.get('grant_type')==='authorization_code')return json({refresh_token:key})
      if(config.body.get('refresh_token')===key)return json({access_token:access,expires_in:3600})
    }
    if(config.headers.authorization!=='Bearer '+access || config.headers['x-goog-user-project']!=='example' || config.headers['x-goog-api-key'])return json({error:{}},401)
    return url.includes('/models?')?json({models:[{name:'models/gemini-flash',supportedGenerationMethods:['generateContent']}]}):gemini()
  }
  assert.equal(await finishBrowser(origin,query.get('state'),'example'),true)
  const settings=await changeAgents({action:'connect',provider:'gemini',ticket:flow.id,model:'gemini-flash',imageModel:'',revision:0,allowMetered:true},true)
  assert.ok(!JSON.stringify(settings).includes(access))
  assert.equal(providerKey(find('gemini')),key)
  updatePlan(1,list=>list.reverse())
  assert.equal((await run()).identity.provider,'gemini')
})

test('Gemini catalogs and requests use the key header and exclude non-generative models', async () => {
  const calls=[]
  global.fetch=async (url,config)=>{
    calls.push({url,config})
    if (url.includes('/models?')) return json({models:[
      {name:'models/gemini-flash',supportedGenerationMethods:['generateContent']},
      {name:'models/gemini-picture-image',supportedGenerationMethods:['generateContent']},
      {name:'models/gemini-embedding',supportedGenerationMethods:['embedContent']}
    ]})
    return gemini()
  }
  const catalog=await changeAgents({action:'models',provider:'gemini',key},true)
  assert.deepEqual(catalog.models.map(m=>m.task),['text','image'])
  await changeAgents({action:'connect',provider:'gemini',key,revision:0,model:'gemini-flash',imageModel:'gemini-picture-image',allowMetered:true},true)
  const {url,config}=calls.at(-1)
  assert.ok(url.endsWith('/v1beta/models/gemini-flash:generateContent'))
  assert.ok(!url.includes(key))
  assert.equal(config.headers['x-goog-api-key'],key)
  assert.equal(JSON.parse(config.body).generationConfig.responseJsonSchema.type,'object')
  assert.equal(find('gemini').imageModel,'gemini-picture-image')
})
test('Codex quota, Gemini 429 and OpenRouter 503 fall through to an OpenCode Console model', async t=>{
  const calls=[]
  global.fetch=async(url,config)=>{
    if(url.endsWith('/v1/models')) return json({data:[
      {id:'paid-model',name:'Paid',type:'chat',api:{'chat-completions':{}},cost:{text:{input:{price:1},output:{price:1}}}},
      {id:'unsupported',type:'chat',api:{messages:{}}}
    ]})
    calls.push({url,config})
    if(url.includes('googleapis')) return json({error:{message:'rate limited'}},429,{'retry-after':'75'})
    if(url.includes('openrouter')) return json({error:{message:'Temporarily unavailable'}},503)
    return reply()
  }
  connect('gemini')
  connect()
  await changeAgents({action:'connect',provider:'opencode',revision:2,key,model:'paid-model',imageModel:'',allowMetered:true},true)
  const cli=t.mock.method(codexWorker,'run',async()=>{throw new Error("You've hit your usage limit. " + key)})
  calls.length=0
  const before=Date.now()
  const result=await run()
  assert.equal(cli.mock.calls[0].arguments[0].allowFallback,true)
  assert.equal(result.identity.provider,'opencode')
  assert.equal(calls.length,3)
  assert.equal(calls[2].url,'https://opencode.ai/inference/openai/v1/chat/completions')
  assert.ok(JSON.parse(calls[2].config.body).messages[0].content.includes('schema.json'))
  assert.equal(calls[2].config.headers.authorization,'Bearer '+key)
  assert.ok(find('gemini').holds.text.until>=before+75_000)
  assert.equal(find('codex').holds.image.issue,'quota')
  assert.equal(find('openrouter').holds.text.issue,'network')
  assert.deepEqual(routerState(true).recent.map(item=>item.issue),[null,'network','limit','quota'])
  assert.ok(!JSON.stringify(routerState(true).recent).includes(key))
  assert.equal((await run()).identity.provider,'opencode')
  assert.equal(cli.mock.callCount(),1)
  assert.equal(calls.length,4)
  const check = execFileSync(process.execPath,['--import','tsx','--input-type=module','-e',
    "import {routerState} from './server/services/ai/state.ts';console.log(routerState().providers.filter(p=>p.holds.text).length)"],
    {encoding:'utf8',windowsHide:true})
  assert.equal(check.trim(),'3')
})

test('an OpenCode model that becomes paid is skipped before sending a key or any library data', async t => {
  saveProvider(0,'opencode',{id:'old-free',cost:'free'},'',key)
  updatePlan(1,list=>list.reverse())
  const cli=t.mock.method(codexWorker,'run',async()=>({text:'{"ok":true}'}))
  const calls=[]
  global.fetch=async (url,request) => {
    calls.push({url,request})
    return json({data:[{id:'old-free',type:'chat',api:{'chat-completions':{}},cost:{text:{input:{price:1},output:{price:2}}}}]})
  }
  assert.equal((await run()).identity.provider,'codex-cli')
  assert.equal(cli.mock.callCount(),1)
  assert.equal(calls.length,1)
  assert.equal(calls[0].request.method,'GET')
  assert.ok(!JSON.stringify(calls).includes(key))
  assert.ok(!JSON.stringify(calls).includes('Private text'))
  assert.equal(find('opencode').holds.text.issue,'pricing')
})

test('an upstream error inside a successful response activates a hold and cannot leak a key in activity', async t => {
  connect()
  updatePlan(1,list=>list.reverse())
  t.mock.method(codexWorker,'run',async()=>({text:'{"ok":true}'}))
  global.fetch=async()=>json({model:key,choices:[{message:{content:'{"ok":true}'}}]})
  assert.equal((await run()).identity.model,'openrouter/free')
  global.fetch=async()=>json({choices:[{error:{code:402,message:key}}]})
  assert.equal((await run()).identity.provider,'codex-cli')
  assert.equal(find('openrouter').holds.text.issue,'quota')
  assert.ok(!JSON.stringify(routerState(true).recent).includes(key))
})

test('a new connection joins the end of the route and changing models preserves the order', () => {
  connect('openrouter')
  connect('gemini')
  const order = () => routerState().providers.filter(p => available(p,'text')).map(p => p.id)
  assert.deepEqual(order(), ['codex','openrouter','gemini'])
  connect('openrouter')
  assert.deepEqual(order(), ['codex','openrouter','gemini'])
})

test('priority is live, validation runs before publishing, replacing or disabling a key takes effect',async t=>{
  connect()
  const old=find('openrouter')
  const cli=t.mock.method(codexWorker,'run',async()=>({text:'{"ok":true}'}))
  await changeAgents({action:'order',providers:['openrouter','codex','gemini','opencode'],revision:1},true)
  global.fetch=async()=>reply('{"wrong":true}')
  assert.equal((await run()).identity.provider,'codex-cli')
  assert.equal(routerState(true).recent[1].issue,'format')
  global.fetch=async()=>reply('{"ok":false}')
  await run({validate:v=>assert.ok(v.ok)})
  assert.equal(cli.mock.callCount(),2)
  global.fetch=async()=>reply('```json\n{"ok":true}\n```')
  assert.equal((await run()).identity.model,'real/model:free')
  recordAttempt(old,'text','old','auth',90000)
  assert.ok(!available(find('openrouter'),'text'))
  connect()
  recordAttempt(old,'text','old','auth',90000)
  assert.ok(available(find('openrouter'),'text'))
  await changeAgents({action:'toggle',provider:'openrouter',enabled:false,revision:3},true)
  assert.equal((await run()).identity.provider,'codex-cli')
  assert.equal(providerKey(find('openrouter')),key)
})

test('provider refusals, local errors and cancellation never trigger fallback',async t=>{
  connect()
  let http=0
  global.fetch=async()=>{http++;return reply()}
  const controller=new AbortController()
  const cli=t.mock.method(codexWorker,'run',async()=>{throw new Error('content_policy violation')})
  await assert.rejects(run(),/declined/)
  cli.mock.mockImplementation(async()=>{controller.abort();throw new Error('429 Too Many Requests')})
  await assert.rejects(run({signal:controller.signal}),{name:'AbortError'})
  assert.equal(http,0)
  assert.deepEqual(find('codex').holds,{})
  updatePlan(1,list=>list.reverse())
  const abortHttp=new AbortController()
  global.fetch=async()=>{abortHttp.abort();throw new Error('fetch failed')}
  await assert.rejects(run({signal:abortHttp.signal}),{name:'AbortError'})
  assert.equal(cli.mock.callCount(),2)
  assert.deepEqual(find('openrouter').holds,{})
})

test('when all routes cool down, work waits without looping and becomes eligible after expiry',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1700000000000})
  connect()
  const cli=t.mock.method(codexWorker,'run',async()=>{throw new Error('workspace routing discovery failed')})
  global.fetch=async()=>json({error:{message:'limit'}},429,{'Retry-After':'90'})
  await assert.rejects(run(),{code:'AI_UNAVAILABLE'})
  assert.ok(blockedAgentJobs().includes('TRANSLATE_CHAPTER'))
  assert.ok(blockedAgentJobs().includes('DETECT_CHARACTER_SKINS'))
  assert.ok(!blockedAgentJobs().includes('GENERATE_CHARACTER_IMAGE'))
  await assert.rejects(run(),{code:'AI_UNAVAILABLE'})
  assert.equal(cli.mock.callCount(),1)
  t.mock.timers.tick(61_000)
  assert.deepEqual(blockedAgentJobs(),[])
  assert.equal(find('openrouter').holds.text.issue,'limit')
  cli.mock.mockImplementation(async()=>({text:'{"ok":true}'}))
  assert.equal((await run()).identity.provider,'codex-cli')
  t.mock.timers.tick(30_000)
  assert.deepEqual(find('openrouter').holds,{})
})

test('pair review checks both files, blocks a changed costume and never falls through to a text-only route',async t=>{
  const {checkImagePair,checkVisualReport}=await import('../server/services/dictionary/skin-review.ts')
  const body=join(process.env.DATA_DIR,'body.png')
  const portrait=join(process.env.DATA_DIR,'portrait.png')
  const frame=(width,height,shape,path)=>sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"><rect width="100%" height="100%" fill="white"/>'+shape+'</svg>')).png().toFile(path)
  await frame(300,450,'<rect x="90" y="30" width="120" height="380"/>',body)
  await frame(300,300,'<circle cx="150" cy="150" r="90"/>',portrait)
  await checkImagePair(body,portrait)
  await assert.rejects(checkImagePair(portrait,portrait),/duplicates/)
  await assert.rejects(checkImagePair(body,body),/square/)
  await frame(300,300,'',portrait)
  await assert.rejects(checkImagePair(body,portrait),/blank/)
  const anatomy={pose:'standing',standardStandingHuman:true,naturalProportions:true,crownY:50,chinY:170,soleY:950,
    ordinaryLimbs:true,armsSeen:2,handsSeen:2,legsSeen:2,feetSeen:2,headInverted:false,
    neckContinuous:true,gravityCorrect:true,matchesAction:true,handsBearingWeight:0,feetBearingWeight:2,
    noseTowards:'left',faceOutsideArch:true}
  const verdict={sameIdentity:true,sameCostume:true,wholeFigure:true,equipment:'matches',intact:true,problem:'',anatomy}
  assert.equal(checkVisualReport(verdict),7.5)
  const kneeling={...verdict,anatomy:{...anatomy,pose:'seated',standardStandingHuman:false,feetSeen:0,feetBearingWeight:0}}
  assert.equal(checkVisualReport(kneeling),null)
  assert.throws(()=>checkVisualReport({...kneeling,wholeFigure:false}),/framing/)
  assert.throws(()=>checkVisualReport({...kneeling,intact:false}),/anatomy/)
  for (const part of ['armsSeen','handsSeen','legsSeen','feetSeen'])
    assert.throws(()=>checkVisualReport({...verdict,anatomy:{...anatomy,[part]:3,pose:'other'}}),/limbs/)
  assert.equal(checkVisualReport({...verdict,anatomy:{...anatomy,ordinaryLimbs:false,armsSeen:4,pose:'other'}}),null)
  const plan={kind:'inverted',backbend:true,noseTowards:'left',handsBearingWeight:2,feetBearingWeight:1}
  const bridge={...anatomy,pose:'other',standardStandingHuman:false,headInverted:true,handsBearingWeight:2,feetBearingWeight:1}
  assert.equal(checkVisualReport({...verdict,anatomy:bridge},plan),null)
  for (const change of [{headInverted:false},{neckContinuous:false},{handsSeen:3},{handsBearingWeight:1},
    {feetBearingWeight:2},{matchesAction:false},{gravityCorrect:false},{faceOutsideArch:false},{noseTowards:'right'}])
    assert.throws(()=>checkVisualReport({...verdict,anatomy:{...bridge,...change}},plan),/needs a revision/)
  for (const chinY of [50,141,212]) assert.throws(()=>checkVisualReport({...verdict,anatomy:{...anatomy,chinY}}),/limb proportions/)
  assert.equal(checkVisualReport({...verdict,anatomy:{...anatomy,pose:'seated',chinY:230}}),null)
  assert.equal(checkVisualReport({...verdict,anatomy:{...anatomy,standardStandingHuman:false,chinY:240}}),null)
  assert.throws(()=>checkVisualReport({...verdict,anatomy:{...anatomy,naturalProportions:false,pose:'seated'}}),/needs a revision/)
  assert.equal(checkVisualReport({...verdict,equipment:'none_required'}),7.5)
  assert.throws(()=>checkVisualReport({...verdict,equipment:'missing_or_wrong'}),/equipment/)
  for (const key of ['sameIdentity','sameCostume','wholeFigure','intact']) {
    assert.throws(()=>checkVisualReport({...verdict,[key]:false,problem:'needs repair'}),/needs repair/)
  }
  connect('openrouter')
  let networkCalls=0
  global.fetch=async()=>{networkCalls++;return reply()}
  t.mock.method(codexWorker,'run',async req=>{
    assert.deepEqual(req.reviewImages,[body,portrait])
    throw new Error('insufficient_quota')
  })
  await assert.rejects(run({reviewImages:[body,portrait]}),{code:'AI_UNAVAILABLE'})
  assert.equal(networkCalls,0)
})

test('a disputed turn needs independent positive evidence from the body alone',async t=>{
  const {reviewIllustration}=await import('../server/services/dictionary/skin-review.ts')
  const root=process.env.DATA_DIR
  const body=join(root,'rider.png'),portrait=join(root,'rider-head.png')
  await sharp({create:{width:320,height:480,channels:3,background:'white'}}).png().toFile(body)
  const anatomy={pose:'seated',standardStandingHuman:false,naturalProportions:true,ordinaryLimbs:true,
    armsSeen:2,handsSeen:2,legsSeen:2,feetSeen:2,headInverted:false,neckContinuous:true,gravityCorrect:true,
    matchesAction:true,noseTowards:'right',faceOutsideArch:true,handsBearingWeight:0,feetBearingWeight:0,
    crownY:40,chinY:175,soleY:640}
  const report={anatomy,sameIdentity:true,sameCostume:true,wholeFigure:true,equipment:'matches',
    intact:true,problem:'',caption:'A rider with dark glasses.'}
  let direction='left',checks=0
  t.mock.method(codexWorker,'run',async req=>{
    if(req.reviewImages.length>1) return {text:JSON.stringify(report)}
    checks++
    assert.deepEqual(req.reviewImages,[body])
    return {text:JSON.stringify({noseTowards:direction,reason:'The nose points to the canvas edge.'})}
  })
  const review=()=>reviewIllustration(root,body,portrait,new AbortController().signal,
    {name:'Rider',introducedAtPosition:7,evidenceJson:'[]'}, {id:'demo',targetLanguage:'id'},'en',
    'Aria',[],undefined,{kind:'action',noseTowards:'left',handsBearingWeight:0,feetBearingWeight:0})
  assert.equal((await review()).proportions.noseTowards,'left')
  for(direction of ['right','front','hidden']) await assert.rejects(review(),/opposite side/)
  report.intact=false
  await assert.rejects(review(),/anatomy/)
  assert.equal(checks,4)
})

test('the avatar follows its own outfit and keeps the configured Codex worker model',async t=>{
  const dir=process.env.DATA_DIR
  const previous=process.env.CODEX_TRANSLATION_MODEL
  process.env.CODEX_TRANSLATION_MODEL='host-art-parent'
  t.after(()=>{ if(previous==null) delete process.env.CODEX_TRANSLATION_MODEL
    else process.env.CODEX_TRANSLATION_MODEL=previous })
  const {faceReference}=await import('../server/services/dictionary/outfit.ts')
  const old=join(dir,'prior.png')
  await sharp({create:{width:100,height:100,channels:3,background:'red'}}).png().toFile(old)
  const face=await faceReference(dir,old)
  assert.equal((await sharp(face).metadata()).width,53)
  const turns=[]
  t.mock.method(codexWorker,'run',async request=>{
    turns.push(request)
    const name=turns.length===1?'character-full.png':'character.png'
    await sharp({create:{width:32,height:turns.length===1?48:32,channels:3,background:'blue'}}).png().toFile(join(dir,name))
  })
  await routeImages(dir,'$imagegen Pair\n\nClose-up: previous pose\n\nLayered riding coat',face,new AbortController().signal)
  assert.equal(turns.length,2)
  assert.ok(turns.every(r=>r.model==='host-art-parent' && r.effort))
  assert.equal(turns[0].referenceImage,face)
  assert.match(turns[0].prompt,/Layered riding coat/)
  assert.doesNotMatch(turns[0].prompt,/previous pose|face clearly readable|mobile avatar/)
  assert.match(turns[0].prompt,/facial reference is for recognition ONLY/)
  assert.match(turns[0].prompt,/crown to soles/)
  assert.doesNotMatch(turns[1].prompt,/crown to soles/)
  assert.equal(turns[1].referenceImage,join(dir,'character-full.png'))
  assert.match(turns[1].prompt,/exact neckline/)
  assert.doesNotMatch(turns[1].prompt,/Layered riding coat/)
})

test('simultaneous renders keep the exact output of their own Codex thread',async t=>{
  const {bindThreadImage}=await import('../server/services/ai/images.ts')
  const home=process.env.CODEX_HOME
  t.after(()=>{if(home==null)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=home})
  const root=process.env.DATA_DIR
  process.env.CODEX_HOME=root
  const a=randomUUID(),b=randomUUID()
  for(const id of [a,b]) {
    const dest=join(root,'generated_images',id)
    await mkdir(dest,{recursive:true})
    await writeFile(join(dest,'render.png'),id)
  }
  const output=join(root,'character.png')
  await writeFile(output,b)
  await bindThreadImage(root,'character.png',a)
  assert.equal(await readFile(output,'utf8'),a)
  await bindThreadImage(root,'character.png','../'+b)
  assert.equal(await readFile(output,'utf8'),a)
  await bindThreadImage(root,'character.png',b)
  assert.equal(await readFile(output,'utf8'),b)
})

test('a private angle grid is cached from the first face and only one angle enters a new scene',async t=>{
  const {identityAngle}=await import('../server/services/ai/images.ts')
  const dir=process.env.DATA_DIR, signal=new AbortController().signal
  const face=join(dir,'first-face.png')
  await sharp({create:{width:96,height:96,channels:3,background:'pink'}}).png().toFile(face)
  // A retried job may contain a pre-cleanup sheet with the first scene's marks.
  const oldDir=join(dir,'identity','angles-grid')
  await mkdir(oldDir,{recursive:true})
  await writeFile(join(oldDir,'identity-angles.png'),await readFile(face))
  let generated=0
  t.mock.method(codexWorker,'run',async input=>{
    generated++
    assert.equal(input.referenceImage,face)
    assert.match(input.prompt,/omit all temporary surface marks/i)
    assert.match(input.prompt,/permanent features/i)
    const rgb=Buffer.alloc(900*900*3)
    for (let i=0;i<900*900;i++) rgb[i*3+Math.floor(i%900/300)]=[80,255,140][Math.floor(i/270000)]
    await sharp(rgb,{raw:{width:900,height:900,channels:3}}).png().toFile(join(input.cwd,'identity-angles.png'))
  })
  const sample=async(noseTowards,kind='standing',pitch='level')=>{
    const file=await identityAngle(dir,face,{kind,noseTowards,pitch},signal)
    if(!file)return
    const {data,info}=await sharp(file).raw().toBuffer({resolveWithObject:true})
    assert.equal(info.width,300)
    assert.equal(info.height,300)
    return [...data.subarray(0,3)]
  }
  assert.equal(await sample('hidden'),undefined)
  assert.equal(generated,0)
  assert.deepEqual(await sample('left'),[255,0,0])
  assert.deepEqual(await sample('front'),[0,255,0])
  assert.deepEqual(await sample('right'),[0,0,255])
  assert.deepEqual(await sample('left','inverted'),[0,0,255])
  for(const [pitch,y] of [['up',80],['down',140]]) {
    assert.deepEqual(await sample('left','standing',pitch),[y,0,0])
    assert.deepEqual(await sample('right','standing',pitch),[0,0,y])
    assert.deepEqual(await sample('front','standing',pitch),[0,y,0])
  }
  assert.equal(generated,1)
})

test('an inverted pose keeps the selected instant, anchors and head orientation independent of the avatar',async()=>{
  const {fullBodyPrompt}=await import('../server/services/ai/images.ts')
  const {posePlanSchema}=await import('../server/services/dictionary/pose.ts')
  const plan=posePlanSchema.parse({kind:'inverted',instant:'Deep bridge on a beam',headAndSpine:'Follow the arch into the inverted skull',
    backbend:true,noseTowards:'left',pitch:'level',headRoll:'neutral',gaze:'Beam',expression:'Calm',
    supports:'Two hands grip the beam and the free leg extends diagonally',handsBearingWeight:2,feetBearingWeight:1,
    gravity:'Loose hair falls to the floor',camera:'Lateral view'})
  const text=fullBodyPrompt('Full body: relaxed standing pose\n\nClose-up: face forward\n\nLeather uniform',plan)
  assert.match(text,/Deep bridge.*Two hands.*Loose hair/)
  assert.match(text,/eyes below the mouth/)
  assert.doesNotMatch(text,/standing pose|upright stance|face forward|crown to soles/)
  assert.match(text,/Leather uniform/)
})

test('image quota between views sends just the completed body to the next provider',async t=>{
  const dir=process.env.DATA_DIR
  const image=await sharp({create:{width:26,height:39,channels:3,background:'green'}}).png().toBuffer()
  const calls=[]
  t.mock.method(codexWorker,'run',async req=>{
    calls.push(req)
    if(calls.length===1) return writeFile(join(dir,'character-full.png'),image)
    throw new Error('insufficient_quota')
  })
  const signal=new AbortController().signal
  await assert.rejects(routeImages(dir,'Outfit A',null,signal),{code:'AI_UNAVAILABLE'})
  assert.equal(find('codex').holds.image.issue,'quota')
  assert.deepEqual(await readFile(join(dir,'character-full.png')),image)
  connect('openrouter','art-model')
  let billed=0
  global.fetch=async (url,config)=>{
    billed++
    const {prompt,input_references}=JSON.parse(config.body)
    assert.match(prompt,/avatar/)
    assert.doesNotMatch(prompt,/Outfit A/)
    const received=Buffer.from(input_references[0].image_url.url.split(',')[1],'base64')
    assert.equal((await sharp(received).metadata()).height,39)
    return json({data:[{b64_json:image.toString('base64')}]})
  }
  await routeImages(dir,'Outfit A',null,signal)
  assert.equal(calls.length,2)
  assert.equal(billed,1)
  assert.deepEqual(await readFile(join(dir,'character-full.png')),image)
  await readFile(join(dir,'character.png'))
})

test('character art skips text models and reuses the full view for the avatar',async t=>{
  connect('gemini')
  connect('openrouter','pair-model')
  t.mock.method(codexWorker,'run',async()=>{throw new Error('insufficient_quota')})
  const image=await sharp({create:{width:10,height:10,channels:3,background:'red'}}).png().toBuffer()
  const calls=[]
  global.fetch=async (url,config)=>{
    calls.push([url,JSON.parse(config.body)])
    return json({data:[{b64_json:image.toString('base64')}]})
  }
  const dir=process.env.DATA_DIR
  await routeImages(dir,'$imagegen Create two images\n\nA house',null,new AbortController().signal)
  assert.equal(calls.length,2)
  assert.equal(calls[0][0],'https://openrouter.ai/api/v1/images')
  assert.equal(calls[0][1].input_references,undefined)
  assert.match(calls[0][1].prompt,/head to boots/)
  assert.match(calls[1][1].prompt,/avatar/)
  assert.match(calls[1][1].input_references[0].image_url.url,/^data:image\/png;base64,/)
  assert.equal((await sharp(join(dir,'character-full.png')).metadata()).width,10)
  await readFile(join(dir,'character.png'))
  assert.equal(routerState(true).recent[0].task,'image')
})

test('known errors are categorized without leaking upstream body text',()=>{
  for(const [message,status,issue] of [
    ['insufficient_quota',429,'quota'],['UsageLimitExceeded',0,'quota'],['API_KEY_INVALID',400,'auth'],
    ['exceeded retry limit, last status: 429 Too Many Requests',0,'limit'],['content_filter',403,'refused'],
    ['Timeout',408,'timeout'],['not found',404,'model'],['context_length_exceeded',400,'context'],
    ['Unsupported parameter response_format',400,'format'],
    ['invalid argument',400,'request'],['network failure',503,'network'],['insufficient credits',402,'quota']
  ]) {
    const err=providerFailure(message+' '+key,status)
    assert.equal(err.issue,issue,message)
    assert.ok(!err.message.includes(key))
  }
})
