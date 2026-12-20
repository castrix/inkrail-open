// Isolated worker process used by ai-worker.mjs. Only transport is simulated.
import assert from 'node:assert/strict'
import { codexWorker } from '../../server/services/codex-app-server.ts'

assert.ok(process.env.INKRAIL_AI_TEST && process.env.DATA_DIR.includes('inkrail-ai-queue-'))
codexWorker.start = async () => {}
codexWorker.run = async () => { throw new Error('usage limit reached') }
let interrupted
global.fetch = async (url, options) => {
  const request = JSON.parse(options.body)
  const google = url.startsWith('https://generativelanguage.googleapis.com/')
  assert.ok(google || url === 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(google ? options.headers['x-goog-api-key'] : options.headers.authorization, (google ? '' : 'Bearer ') + process.env.INKRAIL_AI_TEST)
  const schema = google ? request.generationConfig.responseJsonSchema : request.response_format.json_schema.schema
  const paragraphKeys = schema.properties.paragraphs?.required
  if (paragraphKeys?.includes('p81')) {
    const data = JSON.parse((google ? request.contents[0].parts[0].text : request.messages[1].content).split('SOURCE_JSON=')[1])
    assert.equal(data.continuity.completed,80)
    assert.equal(data.continuity.translatedTitle,'Kereta')
    assert.deepEqual(data.continuity.previous.at(-1),{source:'Paragraph 80',translation:'Bagian 80'})
    assert.deepEqual(data.chapter.paragraphs,{p81:'Paragraph 81'})
    assert.equal(data.glossary[0].translation,'Kereta')
    if (google) assert.deepEqual(data,interrupted)
    else interrupted = data
  }
  if (!google && paragraphKeys?.includes('p81')) {
    return Response.json({ error: { message: 'Too many requests' } }, { status: 429, headers: { 'retry-after': '120' } })
  }
  const text = JSON.stringify(paragraphKeys ? {
    translatedTitle: 'Kereta', glossarySuggestions: [],
    paragraphs: Object.fromEntries(paragraphKeys.map(key => [key, 'Bagian ' + key.slice(1)]))
  } : { chapters: [{ chapterId: 'chapter', entities: [], world:{setting:'',attire:'',quote:''} }] })
  return Response.json(google
    ? { candidates: [{ content: { parts: [{ text }] } }], modelVersion: 'gemini-test' }
    : { choices: [{ message: { content: text } }], model: 'sample/model:free' })
}
await import('../../workers/worker.ts')
