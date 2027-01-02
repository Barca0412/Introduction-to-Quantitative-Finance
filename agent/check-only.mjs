// The stand-in for /check (2027-01-01).
//
// nginx asks the endpoint's /check before it hands out a file under /files/. That endpoint also
// searches papers and is replaced at every release; while it restarts, or if it ever falls over,
// nginx used to hand the file out to anybody. This small program answers the same question and
// nothing else, as nginx's `backup` server: the reader's request goes through without a wait.
//
// It reads the website's session cookie and checks it against the account service's public key,
// exactly as the endpoint does (auth.mjs). It holds no data and no secret, and does not count the
// day's downloads (file-quota.mjs): for the seconds it stands in, a sign-in is still needed but
// downloads are not counted.
//
//   FPR_SESSION_JWKS, FPR_SESSION_ISSUER   as for the endpoint (both are public addresses)
//   node agent/check-only.mjs [--port 8733] [--host 127.0.0.1]
import http from 'node:http'
import { pathToFileURL } from 'node:url'
import { authConfig, createAuth } from './auth.mjs'

/** The request handler: /check and /healthz, nothing else. */
export function createCheckApp(auth) {
  return async (req, res) => {
    const path = String(req.url || '').split('?')[0]
    try {
      if (path === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end('ok\n') }
      if (path !== '/check' || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end() }
      const reader = await auth.session(req)
      res.writeHead(reader ? 204 : 401, { 'Cache-Control': 'no-store', 'X-Check-By': 'backup',
        ...(reader && { 'X-Account-Id': reader.account, ...(reader.email && { 'X-Account-Email': reader.email }) }) })
      res.end()
    } catch (error) {
      console.error('check-only: ' + (error?.stack || error))
      if (!res.headersSent) res.writeHead(500, { 'Cache-Control': 'no-store' })
      res.end()
    }
  }
}

function main(argv = process.argv.slice(2), env = process.env) {
  const arg = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const config = authConfig({ FPR_AUTH_MODE: 'off', FPR_SESSION_JWKS: env.FPR_SESSION_JWKS, FPR_SESSION_ISSUER: env.FPR_SESSION_ISSUER })
  if (!config.session) throw new Error('FPR_SESSION_JWKS and FPR_SESSION_ISSUER are required')
  const port = Number(arg('--port') || 8733), host = arg('--host') || '127.0.0.1'
  const server = http.createServer(createCheckApp(createAuth(config)))
  server.listen(port, host, () => console.log(`check-only: listening on ${host}:${port}, sessions of ${config.session.issuer}`))
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { server.closeAllConnections(); server.close(() => process.exit(0)) })
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
