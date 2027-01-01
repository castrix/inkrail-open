// Run with node tests/ip-https.mjs [verify-N]. Uses temporary data and
// localhost only. Tailscale is simulated, HTTPS is served by Inkrail.
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes, X509Certificate } from 'node:crypto'
import { request } from 'node:https'
import { checkServerIdentity } from 'node:tls'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const build = process.argv[2] || '.output'
assert.match(build, /^(?:verify-\d+|\.output)$/)
const entry = join(build === '.output' ? build : join('work', build), 'server', 'index.mjs')
async function ports() {
  for (let i = 0; i < 25; i++) {
    const a = createServer(), b = createServer()
    try {
      a.listen(0, '127.0.0.1')
      await once(a, 'listening')
      const port = a.address().port
      if (port < 1024 || port >= 65535) continue
      b.listen(port + 1, '127.0.0.1')
      await once(b, 'listening')
      return port
    } catch { /* try another pair */ }
    finally { a.close(); b.close() }
  }
  throw new Error('Two consecutive ports required')
}
const port = await ports(), origin = 'http://127.0.0.1:' + port
const ip = '100.64.33.7', host = ip + ':' + (port + 1), url = 'https://' + host
const tmp = await mkdtemp(join(tmpdir(), 'inkrail-test-https-'))
const env = {
  ...process.env, DATA_DIR: tmp, TAILSCALE_EXE: join(tmp, 'test-only-tailscale.exe'),
  DATABASE_URL: 'file:' + join(tmp, 'db.sqlite').replaceAll('\\', '/'),
  HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1', PORT: String(port), NITRO_PORT: String(port),
  OWNER_PASSWORD: randomBytes(16).toString('hex'), OWNER_SESSION_SECRET: randomBytes(32).toString('hex'),
  INKRAIL_DISABLE_BACKGROUND_JOBS: 'true', REMOTE_BROWSER_CONTROL: 'false', NUXT_AUTH_BYPASS: 'false'
}
let child, cookie, ca
const errors = []
const pageOptions = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' }
const start = async () => {
  child = spawn(process.execPath, ['--import', './tests/fixtures/ip-https.mjs', entry], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', line => process.stdout.write(String(line).slice(0, 180)))
  child.stderr.on('data', line => process.stderr.write(String(line).slice(0, 520)))
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('Host exited')
    if (await fetch(origin + '/api/auth/me').then(r => r.status === (env.NUXT_AUTH_BYPASS === 'true' ? 200 : 401), () => false)) return
    await delay(250)
  }
  throw new Error('Host startup timeout')
}
const stop = async () => {
  if (child && child.exitCode === null) {
    const end = once(child, 'exit')
    child.kill()
    await end
  }
}
const enable = (extra = {}, body = { action: 'enable' }) => fetch(origin + '/api/settings/https', {
  method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-inkrail-https': '1', ...(cookie ? {cookie} : {}), ...extra },
  body: JSON.stringify(body)
})
const secure = (path, options = {}) => new Promise((ok, fail) => {
  const headers = { host: options.host ?? host, origin: url, 'content-type': 'application/json' }
  if (options.cookie) headers.cookie = options.cookie
  const req = request({ hostname: '127.0.0.1', port: port + 1, path, headers, method: options.body ? 'POST' : 'GET', ca,
    agent: false, checkServerIdentity: (_host, cert) => checkServerIdentity(options.ip || ip, cert) }, res => {
    const chunks = []
    res.on('data', chunk => chunks.push(chunk))
    res.on('end', () => ok({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }))
  })
  req.setTimeout(8000, () => req.destroy(new Error('TLS timeout')))
  req.on('error', fail)
  req.end(options.body ? JSON.stringify(options.body) : undefined)
})
async function phone(engine, generate) {
  const browser = await engine.launch({ headless: true })
  const shot = async (tab, label) => {
    if (process.env.INKRAIL_SHOTS) await tab.screenshot({
      path: process.env.INKRAIL_SHOTS + '-' + engine.name() + '-' + label + '.png', animations: 'disabled'
    })
  }
  try {
    const page = await browser.newPage(pageOptions)
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.message.slice(0, 150)))
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0)' }))
    const button = name => page.getByRole('button', { name, exact: true })
    if (generate) {
      await page.goto(origin + '/https')
      await page.getByLabel('Owner password').waitFor()
      await page.context().addCookies([{ name: 'inkrail_session', value: cookie.slice(cookie.indexOf('=') + 1), url: origin }])
      await page.goto(origin + '/https')
      await button('Generate CA').waitFor()
      await shot(page, 'generate')
      await button('Generate CA').tap()
    } else {
      await page.goto(origin + '/settings')
      await page.getByRole('link', { name: 'HTTPS by IP', exact: true }).tap()
    }
    const download = page.getByRole('link', { name: 'Download CA', exact: true })
    await download.waitFor()
    await page.getByText('HTTPS online', { exact: true }).waitFor()
    assert.equal(await download.getAttribute('href'), '/inkrail-ca.cer')
    assert.equal(await page.getByRole('link', { name: 'Open HTTPS' }).getAttribute('href'), url + '/https')
    assert.equal(await button('iPhone').getAttribute('aria-pressed'), 'true')
    await page.evaluate(() => document.fonts.ready)
    await shot(page, 'phone')
    await button('Other device').tap()
    const code = page.getByRole('img', { name: /QR code/ })
    await code.waitFor()
    assert.ok(await code.evaluate(async el => { await el.decode(); return el.naturalWidth > 100 }))
    const remote = 'http://' + ip + ':' + port + '/https'
    await button(remote).waitFor()
    await shot(page, 'qr')
    await button('Close dialog').tap()
    await button('Android').tap()
    await page.getByText('CA certificate', { exact: true }).waitFor()
    await button('Computer').tap()
    await page.getByRole('link', { name: /Download PEM/ }).waitFor()
    for (const width of [320, 402, 1280]) {
      await page.setViewportSize({ width, height: 874 })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow at ' + width)
      if (width !== 402) await shot(page, String(width))
    }
    console.log(engine.name(), 'device instructions, QR, download and layout OK')
  } finally { await browser.close() }
}
try {
  await writeFile(join(tmp, 'db.sqlite'), '')
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], { env, stdio: 'pipe', encoding: 'utf8', windowsHide: true })
  await start()
  assert.equal((await fetch(origin + '/inkrail-ca.cer')).status, 404)
  assert.equal((await enable()).status, 401)
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({password: env.OWNER_PASSWORD}) })
  assert.equal(login.status, 200)
  cookie = login.headers.getSetCookie()[0].split(';')[0]
  assert.equal((await enable({ origin: 'https://different.invalid' })).status, 403)
  assert.equal((await enable({ 'x-inkrail-https': '' })).status, 403)
  assert.equal((await enable({}, { action: 'enable', ip: '192.168.0.1' })).status, 400)
  console.log('No CA before setup. Owner and origin checks OK')
  await phone(chromium, true)
  const response = await fetch(origin + '/inkrail-ca.cer')
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /x-x509-ca-cert/)
  ca = Buffer.from(await response.arrayBuffer())
  const root = new X509Certificate(ca)
  assert.ok(root.ca)
  assert.deepEqual(root.raw, ca)
  const pem = await (await fetch(origin + '/inkrail-ca.cer?format=pem')).text()
  assert.deepEqual(new X509Certificate(pem).raw, ca)
  assert.doesNotMatch(pem, /PRIVATE/)
  ca = pem // Node TLS expects a PEM trust list, mobile configuration uses DER.
  assert.equal((await (await enable()).json()).ca.fingerprint, root.fingerprint256)
  const locked = await secure('/https')
  assert.equal(locked.status, 302)
  assert.match(locked.headers.location, /^\/login(?:\?|$)/)
  assert.equal((await secure('/api/extensions')).status, 401)
  assert.equal((await secure('/api/auth/me', { host: 'localhost:' + port })).status, 421)
  await assert.rejects(secure('/', { ip: '100.64.33.9' }), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
  const secureLogin = await secure('/api/auth/login', { body: { password: env.OWNER_PASSWORD } })
  assert.equal(secureLogin.status, 200)
  const newCookie = secureLogin.headers['set-cookie'][0]
  assert.match(newCookie, /;\s*Secure/i)
  const protectedApi = await secure('/api/browser/sessions', {cookie: newCookie.split(';')[0]})
  assert.equal(protectedApi.status, 200)
  assert.equal(JSON.parse(protectedApi.text).canControl, false, 'tailnet must not inherit loopback permissions')
  console.log('DER and PEM, certificate chain, IP binding, TLS cookies, wrong IP and host checks OK')
  await stop()
  env.REMOTE_BROWSER_CONTROL = 'true'
  env.NUXT_AUTH_BYPASS = 'true'
  await start()
  assert.equal((await secure('/api/extensions')).status, 200)
  assert.equal((await secure('/api/auth/me', {cookie:'inkrail_session=expired'})).status, 200)
  assert.equal((await fetch(origin + '/api/internal/source')).status, 401)
  assert.equal((await enable({ origin: 'https://different.invalid' })).status, 403)
  const state = await (await fetch(origin + '/api/settings/https')).json()
  assert.equal(state.ready, true)
  assert.equal(state.ca.fingerprint, root.fingerprint256)
  assert.equal((await secure('/library')).status, 200)
  await phone(webkit, false)
  assert.deepEqual(errors, [])
  console.log('IP_HTTPS_PASSED', build)
} finally {
  await stop()
  if (resolve(tmp).startsWith(join(tmpdir(), 'inkrail-test-https-'))) await rm(tmp, { recursive: true, force: true, maxRetries: 4 })
}
