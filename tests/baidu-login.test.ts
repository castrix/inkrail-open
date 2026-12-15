import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { baiduLogin, qrPixels } from '../server/services/baidu-login'

const cli = vi.hoisted(() => ({ spawn:vi.fn(), account:vi.fn() }))
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(),
  spawn:cli.spawn
}))
vi.mock('../server/services/baidu-client', () => ({ baiduClient: () => ({ account:cli.account }) }))
const child = () => Object.assign(new EventEmitter(), {
  exitCode:null, killed:false, kill:vi.fn(), stdout:new PassThrough(), stderr:new PassThrough()
})
beforeEach(() => {
  vi.stubEnv('BAIDUPCS_QR',process.execPath)
  cli.spawn.mockReset()
  cli.account.mockReset().mockRejectedValue(new Error('signed out'))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

it('renders upper/lower block rows with a white margin and refuses non-matrix output', () => {
  const rows=Array.from({length:13},()=>'█▀▄ ' + '█'.repeat(21))
  const frame=qrPixels(rows)!
  expect(frame.size).toBe(33)
  expect([...frame.pixels.subarray(4*33+4,4*33+8)]).toEqual([255,255,0,0])
  expect([...frame.pixels.subarray(5*33+4,5*33+8)]).toEqual([255,0,255,0])
  expect(frame.pixels[0]).toBe(255)
  expect(qrPixels(rows.slice(1))).toBeUndefined()
  expect(qrPixels(['private-output', ...rows])).toBeUndefined()
  expect(qrPixels(['█'.repeat(200)])).toBeUndefined()
})

it('does not start a second login for a signed-in user, or run a relative executable', async () => {
  cli.account.mockResolvedValueOnce('7000001')
  expect(await baiduLogin('start')).toEqual({state:'connected'})
  vi.stubEnv('BAIDUPCS_QR','helper.exe')
  expect(await baiduLogin('start')).toEqual({state:'missing'})
  expect(cli.spawn).not.toHaveBeenCalled()
})

it('isolates the QR by request ID, drops output and clears the image on cancel', async () => {
  const proc=child()
  cli.spawn.mockReturnValue(proc)
  const {id}=await baiduLogin('start')
  expect(id).toBeTruthy()
  expect(await baiduLogin('start')).toEqual({state:'busy'})
  expect(await baiduLogin('poll','other')).toEqual({state:'expired'})
  expect(await baiduLogin('cancel','other')).toEqual({state:'expired'})
  expect(proc.kill).not.toHaveBeenCalled()
  proc.stderr.write('sensitive-output\n')
  proc.stdout.write(('█'.repeat(25)+'\n').repeat(13))
  await vi.waitFor(async () => expect((await baiduLogin('poll',id)).state).toBe('scan'), { timeout:5000 })
  const code=await baiduLogin('poll',id)
  expect(code.image).toMatch(/^iVBOR/)
  expect(JSON.stringify(code)).not.toContain('sensitive')
  expect((await baiduLogin('poll',id,true)).image).toBeUndefined()
  await baiduLogin('cancel',id)
  expect(proc.kill).toHaveBeenCalledOnce()
  expect((await baiduLogin('poll',id)).state).toBe('expired')
  expect((await baiduLogin('poll',id)).image).toBeUndefined()
})

it('expires after five minutes, then validates the account before reporting success', async () => {
  vi.useFakeTimers()
  const proc=child()
  cli.spawn.mockReturnValueOnce(proc)
  const pending=await baiduLogin('start')
  await vi.advanceTimersByTimeAsync(300_050)
  expect(await baiduLogin('poll',pending.id)).toMatchObject({state:'expired'})
  expect(proc.kill).toHaveBeenCalledOnce()
  const next=child()
  cli.spawn.mockReturnValueOnce(next)
  const second=await baiduLogin('start')
  expect(second.id).not.toEqual(pending.id)
  next.emit('close',0)
  await vi.advanceTimersByTimeAsync(1)
  expect(await baiduLogin('poll',second.id)).toMatchObject({state:'failed'})
  const last=child()
  cli.spawn.mockReturnValueOnce(last)
  const final=await baiduLogin('start')
  cli.account.mockResolvedValueOnce('7000001')
  last.emit('close',0)
  await vi.advanceTimersByTimeAsync(1)
  expect(await baiduLogin('poll',final.id)).toMatchObject({state:'connected'})
})
