import { createCipheriv, createDecipheriv, generateKeyPair, hkdfSync, randomBytes, X509Certificate, createPrivateKey } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { promisify } from 'node:util'

export function tailnetIP(ip: string) {
  if (!isIPv4(ip)) return false
  const [first, second] = ip.split('.').map(Number)
  return first === 100 && second! >= 64 && second! < 128
}

export type IpCertificate = { ip: string, ca: string, cert: string, key: string }
const day = 86400000
const pair = promisify(generateKeyPair)

export async function issueIpCertificate(ip: string, now = Date.now()): Promise<IpCertificate> {
  if (!tailnetIP(ip)) throw new Error('No Tailscale IPv4 address')
  const { default: forge } = await import('node-forge')
  const { pki } = forge
  const makeKeys = async (modulusLength: number) => {
    const keys = await pair('rsa', { modulusLength })
    return {
      privateKey: pki.privateKeyFromPem(keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString()),
      publicKey: pki.publicKeyFromPem(keys.publicKey.export({ format: 'pem', type: 'spki' }).toString())
    }
  }
  const [issuer, host] = await Promise.all([makeKeys(3072), makeKeys(2048)])
  const randomSerial = () => '01' + randomBytes(19).toString('hex')
  const start = new Date(now - 5 * 60_000)
  const ca = pki.createCertificate()
  ca.serialNumber = randomSerial()
  ca.publicKey = issuer.publicKey
  ca.validity.notBefore = start
  ca.validity.notAfter = new Date(now + 810 * day)
  const name = [{ name: 'commonName', value: 'Inkrail CA ' + ca.serialNumber.slice(-8).toUpperCase() }]
  ca.setSubject(name)
  ca.setIssuer(name)
  ca.setExtensions([
    { name: 'basicConstraints', critical: true, cA: true, pathLenConstraint: 0 },
    { name: 'keyUsage', critical: true, keyCertSign: true, cRLSign: true },
    { name: 'subjectKeyIdentifier' }
  ])
  ca.sign(issuer.privateKey, forge.md.sha256.create())
  const leaf = pki.createCertificate()
  leaf.serialNumber = randomSerial()
  leaf.publicKey = host.publicKey
  leaf.validity.notBefore = start
  leaf.validity.notAfter = new Date(now + 800 * day)
  leaf.setSubject([{ name: 'commonName', value: ip }])
  leaf.setIssuer(ca.subject.attributes)
  leaf.setExtensions([
    { name: 'basicConstraints', critical: true, cA: false },
    { name: 'keyUsage', critical: true, digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 7, ip }] },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: ca.generateSubjectKeyIdentifier().getBytes() }
  ])
  leaf.sign(issuer.privateKey, forge.md.sha256.create())
  // The CA signs this IP exactly once. Its signing key never goes to disk.
  return { ip, ca: pki.certificateToPem(ca), cert: pki.certificateToPem(leaf), key: pki.privateKeyToPem(host.privateKey) }
}

export function inspectIpCertificate(entry: IpCertificate, ip: string, now = Date.now()) {
  const ca = new X509Certificate(entry.ca)
  const cert = new X509Certificate(entry.cert)
  if (!tailnetIP(entry.ip) || !ca.ca || cert.ca || !ca.verify(ca.publicKey) || !cert.checkIssued(ca) ||
      !cert.verify(ca.publicKey) || !cert.checkPrivateKey(createPrivateKey(entry.key)) ||
      cert.subjectAltName !== 'IP Address:' + entry.ip || cert.checkIP(entry.ip) !== entry.ip) throw new Error('Invalid Inkrail certificate')
  const expires = Math.min(Date.parse(ca.validTo), Date.parse(cert.validTo))
  const changed = ip !== entry.ip
  const expired = expires <= now
  if (Date.parse(cert.validFrom) > now || Date.parse(ca.validFrom) > now) throw new Error('Check PC time')
  return { name: ca.subject.replace(/^CN=/, ''), fingerprint: ca.fingerprint256, expires, changed, expired }
}

// Bind the host key to this Inkrail installation and port. The app never
// accepts certificates, IP addresses, signing requests or file paths via HTTP.
function storageKey(secret: string, port: number) {
  if (!secret || secret.length < 32) throw new Error('Configure the Inkrail owner session secret.')
  return Buffer.from(hkdfSync('sha256', secret, 'Inkrail', 'private-ip-https-v1/' + port, 32))
}

export function sealIpCertificate(entry: IpCertificate, secret: string, port: number) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', storageKey(secret, port), iv)
  const data = Buffer.concat([cipher.update(JSON.stringify(entry)), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data])
}
export function unsealIpCertificate(data: Buffer, secret: string, port: number): IpCertificate {
  const decipher = createDecipheriv('aes-256-gcm', storageKey(secret, port), data.subarray(0, 12))
  decipher.setAuthTag(data.subarray(12, 28))
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'))
}
