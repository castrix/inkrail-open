import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const git = args => execFileSync('git', args, { maxBuffer: 128 * 1024 * 1024 })
const files = git(['ls-files','-z']).toString().split('\0').filter(Boolean)
if (!files.length) throw new Error('No tracked files to audit. Stage the public source first.')
const forbidden = /(^|\/)(data|work|node_modules|\.nuxt|\.runtime|\.keys|\.output[^/]*)(\/|$)|(^|\/)\.env(?!\.example$)|\.(?:db(?:-.*)?|sqlite\d*(?:-.*)?|tmb|log|pem|key|pfx|exe|zip)$|(^|\/)(?:[a-z-]*-)?otp[-./]/i
const failures = []

function inspect(path, text) {
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) failures.push(path + ' contains a private key')
  if (/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9]{30,})\b/.test(text)) failures.push(path + ' contains a credential-like token')
  if (/[A-Za-z]:[\\/]+Users[\\/]+(?!Public\b|<)[^\\/\s]+/i.test(text)) failures.push(path + ' contains a personal home path')
  if (/\b(?:OtpVault|OtpResult|INKRAIL_OTP_[A-Z_]+|OTP_(?:ADB|ACCESS)_[A-Z_]+)\b|otp[-_ ](?:machine|listener|results|phone|vault|crypto)|\.[a-z0-9-]+\.ts\.net/i.test(text)) failures.push(path + ' contains a private tool')
  if (path === '.env.example' && /^(?:[A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|_KEY|USERNAME)|INKRAIL_APPS_FILE|TAILSCALE_IP)=.+/m.test(text)) failures.push(path + ' contains private configuration')
}

const unstaged = new Set(git(['diff', '--name-only','-z']).toString().split('\0'))
for (const path of files) {
  if (forbidden.test(path)) { failures.push(path + ' is private or generated'); continue }
  if (path === 'scripts/check-public.mjs' || /\.(?:ico|png|webp|mp4|woff2?)$/i.test(path)) continue
  inspect(path, readFileSync(path, 'utf8'))
  if (unstaged.has(path)) inspect(path, git(['show', ':' + path]).toString())
}
if (failures.length) throw new Error(failures.join('\n'))
console.log('Public export audit passed for ' + files.length + ' tracked files.')
