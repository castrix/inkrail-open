import { withDemoServer } from './demo-server.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readdir } from 'node:fs/promises'

const selection = process.argv.slice(2)
const files = (await readdir('tests')).filter(p => p.endsWith('.browser.mjs') &&
  (selection.length ? selection.some(name => p === name+'.browser.mjs') : p !== 'offline-novels.browser.mjs'))
if (!files.length || (selection.length && selection.length !== files.length)) throw new Error('Unknown browser test')
await withDemoServer(async ({port}) => {
  const child = spawn(process.execPath,['--test','--test-concurrency=1',...files.map(file => 'tests/'+file)],{
    stdio:'inherit',windowsHide:true,env:{...process.env,INKRAIL_TEST_PORT:String(port)}
  })
  const [code] = await once(child, 'exit')
  process.exitCode = code ?? 1
})
