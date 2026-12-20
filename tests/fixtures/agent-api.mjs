// Preloaded only by the isolated browser test. Keep Nitro's real HTTP handlers,
// local settings file, access checks, catalog parsing and structured probes.
import assert from 'node:assert/strict'
assert.ok(process.env.DATA_DIR.includes('inkrail-ai-ui-') && process.env.INKRAIL_AI_TEST)
const original = global.fetch
const key = process.env.INKRAIL_AI_TEST
global.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url || input)
  if (!['openrouter.ai','opencode.ai','generativelanguage.googleapis.com'].includes(url.hostname)) return original(input,init)
  const headers = new Headers(init.headers)
  if (url.pathname === '/inference/go/v1/usage') {
    assert.equal(headers.get('authorization'),'Bearer '+key)
    return Response.json({usage:{
      rolling:{percent:12,resetsAt:'2027-01-01T15:00:00Z'},
      weekly:{percent:43,resetsAt:'2027-01-04T00:00:00Z'},
      monthly:{percent:22,resetsAt:'2027-02-01T00:00:00Z'}
    }})
  }
  if (url.pathname === '/api/v1/key') {
    assert.equal(headers.get('authorization'),'Bearer '+key)
    return Response.json({data:{label:key,usage_daily:0.32,limit:10,limit_remaining:7.5}})
  }
  if (url.pathname !== '/api/v1/auth/keys' && (init.method === 'POST' || url.hostname.includes('googleapis'))) {
    if ((headers.get('x-goog-api-key') || headers.get('authorization')?.replace(/^Bearer /, '')) !== key) {
      return Response.json({ error: { message: 'Invalid key ' + key } }, { status:401 })
    }
  }
  if (url.pathname === '/api/v1/models') return Response.json({data:Array.from({length:15}, (_,n) => ({
    id:n ? 'example/model-'+n : 'openrouter/free', name:n ? 'Model '+n : 'Free Models Router',
    pricing:{prompt:String(n),completion:String(n)}, architecture:{output_modalities:['text']}, supported_parameters:['structured_outputs']
  }))})
  if (url.pathname === '/api/v1/images/models') return Response.json({data:[
    {id:'example/art',name:'Image model',architecture:{input_modalities:['text','image']},supported_parameters:{input_references:{min:0,max:10}}}
  ]})
  if (url.pathname === '/v1beta/models') return Response.json({models:[
    {name:'models/gemini-flash',displayName:'Gemini Flash',supportedGenerationMethods:['generateContent']},
    {name:'models/gemini-image',displayName:'Gemini Image',supportedGenerationMethods:['generateContent']}
  ]})
  if (url.pathname === '/inference/v1/models') return Response.json({data:[
    {id:'demo-free',name:'Demo',type:'chat',api:{'chat-completions':{}},cost:{text:{input:{price:0},output:{price:0}}}},
    {id:'demo-paid',name:'Paid',type:'chat',api:{'chat-completions':{}},cost:{text:{input:{price:1},output:{price:1}}}}
  ]})
  if (url.pathname === '/api/v1/auth/keys') return Response.json({key})
  if (url.pathname.endsWith(':generateContent')) return Response.json({candidates:[{content:{parts:[{text:'{"ok":true}'}]}}]})
  if (url.pathname.endsWith('/chat/completions')) return Response.json({choices:[{message:{content:'{"ok":true}'}}]})
  return Response.json({error:{message:'Unsupported test URL'}},{status:404})
}
