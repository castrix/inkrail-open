import { ipHttps } from '../services/ip-https'

// A new device must be able to obtain the public trust anchor before it
// can sign in over HTTPS. Only parse and re-encode the public X.509 CA.
export default defineEventHandler(async event => {
  const pem = getQuery(event).format === 'pem'
  const ca = await ipHttps()?.publicCA(pem).catch(() => undefined)
  if (!ca) throw createError({ statusCode: 404, statusMessage: 'No active CA. Open Settings and choose HTTPS by IP.' })
  setHeaders(event, {
    'content-type': pem ? 'application/x-pem-file' : 'application/x-x509-ca-cert',
    'content-disposition': pem ? 'attachment; filename="Inkrail-CA.pem"' : 'inline; filename="Inkrail-CA.cer"',
    'cache-control': 'no-store',
    'content-length': ca.length,
    'x-content-type-options': 'nosniff'
  })
  return ca
})
