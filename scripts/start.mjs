import { spawn } from 'node:child_process'
import { createServer, isIP, Socket } from 'node:net'

const port = Number(process.env.PORT || 4000)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535')
const tailscaleIp = (process.env.TAILSCALE_IP || '').trim()
function isTailscaleIpv4(value) {
  if (isIP(value) !== 4) return false
  const [first, second] = value.split('.').map(Number)
  return first === 100 && second >= 64 && second <= 127
}
if (tailscaleIp && !isTailscaleIpv4(tailscaleIp)) throw new Error('TAILSCALE_IP must be an address in 100.64.0.0/10')

function listen(server, host, selectedPort) {
  return new Promise((resolve, reject) => {
    const failed = error => { server.off('listening', ready); reject(error) }
    const ready = () => { server.off('error', failed); resolve() }
    server.once('error', failed); server.once('listening', ready); server.listen(selectedPort, host)
  })
}

function availableLoopbackPort() {
  const server = createServer()
  return listen(server, '127.0.0.1', 0).then(() => {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Could not reserve an internal port')
    return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve(address.port)))
  })
}

if (!tailscaleIp) {
  await import(new URL('../.output/server/index.mjs', import.meta.url).href)
} else {
  const internalPort = await availableLoopbackPort()
  const proxies = ['127.0.0.1', tailscaleIp].map(host => ({ host, server: createServer(client => {
    const upstream = new Socket()
    upstream.connect(internalPort, '127.0.0.1')
    client.pipe(upstream); upstream.pipe(client)
    const close = () => { client.destroy(); upstream.destroy() }
    client.on('error', close); upstream.on('error', close)
  }) }))
  try { await Promise.all(proxies.map(proxy => listen(proxy.server, proxy.host, port))) }
  catch (error) { for (const proxy of proxies) proxy.server.close(); throw error }

  const child = spawn(process.execPath, ['--import', './scripts/launcher/status-feed.mjs', '.output/server/index.mjs'], {
    cwd: process.cwd(), windowsHide: true, stdio: 'inherit',
    env: { ...process.env, HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1', PORT: String(internalPort), NITRO_PORT: String(internalPort) }
  })
  child.once('error', error => { throw error })
  child.once('exit', code => {
    for (const proxy of proxies) proxy.server.close()
    process.exitCode = code ?? 1
  })
  const stop = () => { if (!child.killed) child.kill(); for (const proxy of proxies) proxy.server.close() }
  process.once('SIGINT', stop); process.once('SIGTERM', stop)
  console.log(`Listening locally on http://127.0.0.1:${port}`)
  console.log(`Listening on Tailscale at http://${tailscaleIp}:${port}`)
}
