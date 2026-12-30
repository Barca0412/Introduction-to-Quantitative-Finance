// Lets an AI client that can only register itself sign in (RFC 7591, dynamic client registration).
//
// The login service (Logto) accepts a client that names itself by a metadata URL, which is what
// Codex and Claude Code do. It has no registration endpoint, so a client that knows only that
// way (DeepSeek Harness) gives up before the sign-in page opens. This small service fills the gap:
//
//   GET  /.well-known/oauth-authorization-server/...   the login service's own metadata, with one
//                                                      line added: where to register;
//   POST <the registration path>                       creates a public client in the login service
//                                                      and answers with its client_id.
//
// It runs on its own, apart from the MCP endpoint, because it holds the login service's
// management secret and that secret can do anything there (Logto 1.47 has no narrower grant).
// The MCP specification deprecated this way of registering in 2026-07 and keeps it for at least
// a year, so this is the smallest version that works: register, reuse, limit. No clean-up job.
//
// Settings (environment, read from the service's EnvironmentFile):
//   FPR_AUTH_ISSUER             https://auth.hfthnu.com/oidc                         required
//   FPR_LOGTO_ENDPOINT          where to reach the login service; default: the issuer without /oidc
//   FPR_LOGTO_M2M_ID, _SECRET   the machine-to-machine app that may create applications   required
//   FPR_LOGTO_M2M_RESOURCE      default https://default.logto.app/api
//   FPR_REGISTER_URL            the public address of the registration endpoint;
//                               default: <issuer host>/connect/register
//   FPR_REGISTER_STATE_DIR      where clients.json is kept                               required
//   FPR_REGISTER_HTTPS_HOSTS    hosts an https redirect may point at; default claude.ai,claude.com,chatgpt.com
//   FPR_REGISTER_PER_HOUR       new clients one address may register in an hour; default 5
//   FPR_REGISTER_MAX            clients kept in all; default 2000
//   FPR_REGISTER_NAME_SUFFIX    added to the name shown on the consent page; default " (self-registered)"
//   FPR_REGISTER_USER_SCOPES, FPR_REGISTER_RESOURCE_SCOPES
//                               comma-separated; granted to each new client when set (see README)
import http from 'node:http'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isEntry } from './entry.mjs'

const MAX_BODY = 16 * 1024
const MAX_URIS = 5
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
// A redirect to one of these would run code or read files on the user's machine.
const FORBIDDEN_SCHEMES = new Set(['javascript', 'data', 'file', 'vbscript', 'blob', 'about', 'ftp', 'ws', 'wss'])
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, MCP-Protocol-Version', 'Access-Control-Max-Age': '86400' }

const list = value => String(value || '').split(',').map(s => s.trim()).filter(Boolean)

/** The settings, from the environment the service starts with. */
export function registerConfig(env = process.env) {
  const issuer = String(env.FPR_AUTH_ISSUER || '').replace(/\/$/, '')
  if (!issuer) throw new Error('FPR_AUTH_ISSUER is required (e.g. https://auth.hfthnu.com/oidc)')
  const number = (name, fallback) => {
    const n = env[name] === undefined || env[name] === '' ? fallback : Number(env[name])
    if (!Number.isInteger(n) || n < 1) throw new Error(name + ' must be a whole number above zero')
    return n
  }
  return {
    issuer,
    endpoint: String(env.FPR_LOGTO_ENDPOINT || issuer.replace(/\/oidc$/, '')).replace(/\/$/, ''),
    registerUrl: env.FPR_REGISTER_URL || new URL(issuer).origin + '/connect/register',
    management: env.FPR_LOGTO_M2M_ID && env.FPR_LOGTO_M2M_SECRET
      ? { id: env.FPR_LOGTO_M2M_ID, secret: env.FPR_LOGTO_M2M_SECRET, resource: env.FPR_LOGTO_M2M_RESOURCE || 'https://default.logto.app/api' } : null,
    stateDir: env.FPR_REGISTER_STATE_DIR || '',
    httpsHosts: new Set(list(env.FPR_REGISTER_HTTPS_HOSTS ?? 'claude.ai,claude.com,chatgpt.com').map(h => h.toLowerCase())),
    perHour: number('FPR_REGISTER_PER_HOUR', 5),
    max: number('FPR_REGISTER_MAX', 2000),
    nameSuffix: env.FPR_REGISTER_NAME_SUFFIX ?? ' (self-registered)',
    userScopes: list(env.FPR_REGISTER_USER_SCOPES),
    resourceScopes: list(env.FPR_REGISTER_RESOURCE_SCOPES),
  }
}

/** What a client is told when its request is refused: the RFC 7591 error codes. */
export class RegisterError extends Error {
  constructor(status, error, description, headers) { super(description); this.status = status; this.error = error; this.headers = headers }
}
const bad = (error, description) => new RegisterError(400, error, description)

/**
 * A redirect address this service will register, as the client sent it, or a RegisterError.
 * Allowed: http on this machine's own loopback (an app listening locally), an app's own
 * scheme (cursor://...), and https on a short list of hosts. An https address anywhere
 * else is refused: anyone could then register under a well-known name, send a user a
 * sign-in link, and receive that user's code on a site of their own.
 */
export function checkRedirect(value, httpsHosts) {
  if (typeof value !== 'string' || !value || value.length > 300) throw bad('invalid_redirect_uri', 'Each redirect URI must be a string of at most 300 characters')
  if (/[\s\\<>"`{}|^]/.test(value)) throw bad('invalid_redirect_uri', 'A redirect URI may not contain spaces or these characters: \\ < > " ` { } | ^')
  let url
  try { url = new URL(value) } catch { throw bad('invalid_redirect_uri', 'Not a URI: ' + value.slice(0, 80)) }
  if (url.hash || value.includes('#')) throw bad('invalid_redirect_uri', 'A redirect URI may not have a fragment')
  if (url.username || url.password) throw bad('invalid_redirect_uri', 'A redirect URI may not carry a user name or password')
  const scheme = url.protocol.slice(0, -1)
  if (scheme === 'http') {
    if (!LOOPBACK.has(url.hostname)) throw bad('invalid_redirect_uri', 'An http redirect URI must point at 127.0.0.1, localhost or [::1]')
    return value
  }
  if (scheme === 'https') {
    if (!httpsHosts.has(url.hostname.toLowerCase())) throw bad('invalid_redirect_uri', 'https redirect URIs are accepted for known hosts only. A web client should name itself with a client ID metadata document instead')
    return value
  }
  if (FORBIDDEN_SCHEMES.has(scheme) || !/^[a-z][\d+_a-z-]*(\.[\d+_a-z-]+)*$/.test(scheme)) throw bad('invalid_redirect_uri', 'The scheme "' + scheme.slice(0, 40) + '" is not accepted')
  return value
}

/** A redirect address without the loopback port, which changes each time such an app starts. */
function withoutLoopbackPort(value) {
  const url = new URL(value)
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) url.port = ''
  return url.href
}

/** What a registration request asks for, checked. `name` is what the consent page will show. */
export function checkRequest(body, config) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('invalid_client_metadata', 'The request body must be a JSON object')
  const uris = body.redirect_uris
  if (!Array.isArray(uris) || !uris.length) throw bad('invalid_redirect_uri', 'redirect_uris is required: a list with at least one address')
  if (uris.length > MAX_URIS) throw bad('invalid_redirect_uri', 'At most ' + MAX_URIS + ' redirect URIs')
  const redirectUris = [...new Set(uris.map(uri => checkRedirect(uri, config.httpsHosts)))]
  const grants = body.grant_types
  if (grants !== undefined && (!Array.isArray(grants) || !grants.includes('authorization_code'))) throw bad('invalid_client_metadata', 'grant_types must include authorization_code')
  const responses = body.response_types
  if (responses !== undefined && (!Array.isArray(responses) || !responses.includes('code'))) throw bad('invalid_client_metadata', 'response_types must include code')
  // Control characters and markup never reach the consent page; a missing name gets a plain one.
  const raw = typeof body.client_name === 'string' ? body.client_name : ''
  const name = raw.replace(/[\p{Cc}\p{Cf}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'MCP client'
  const key = createHash('sha256').update(JSON.stringify([name.toLowerCase(), redirectUris.map(withoutLoopbackPort).sort()])).digest('hex')
  return { name, redirectUris, key }
}

/** The answer to a registration (RFC 7591 section 3.2.1). Public clients only: never a secret. */
const answerOf = (entry, request) => ({
  client_id: entry.client_id,
  client_id_issued_at: Math.floor(Date.parse(entry.created) / 1000),
  client_name: request.name,
  redirect_uris: request.redirectUris,
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
  application_type: 'native',
})

/**
 * The one place that knows the login service is Logto: its metadata, and creating a client
 * in it. Replacing the login service means replacing this function and nothing else here.
 */
export function logtoClients(config, { fetch: get = fetch, now = () => Date.now() } = {}) {
  let token = null
  async function managementToken() {
    if (token && token.expires > now() + 60_000) return token.value
    const m = config.management
    const response = await get(config.endpoint + '/oidc/token', { method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(m.id + ':' + m.secret).toString('base64') },
      body: new URLSearchParams({ grant_type: 'client_credentials', resource: m.resource, scope: 'all' }) })
    if (!response.ok) throw new Error('login service token: HTTP ' + response.status)
    const body = await response.json()
    token = { value: body.access_token, expires: now() + (body.expires_in || 600) * 1000 }
    return token.value
  }
  async function api(path, { method = 'GET', body } = {}) {
    const response = await get(config.endpoint + '/api' + path, { method, signal: AbortSignal.timeout(10_000),
      headers: { authorization: 'Bearer ' + await managementToken(), ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) })
    if (response.status === 401) token = null
    return response
  }
  let cached = null
  return {
    /** The login service's own metadata, kept for five minutes. */
    async metadata() {
      if (cached && cached.until > now()) return cached.value
      const response = await get(config.endpoint + '/oidc/.well-known/openid-configuration', { signal: AbortSignal.timeout(10_000) })
      if (!response.ok) throw new Error('login service metadata: HTTP ' + response.status)
      const value = await response.json()
      if (String(value.issuer || '').replace(/\/$/, '') !== config.issuer) throw new Error('login service metadata names another issuer: ' + value.issuer)
      cached = { value, until: now() + 300_000 }
      return value
    },
    /** A public, third-party client (so the consent page is shown) for an app on the user's machine. */
    async create({ name, redirectUris }) {
      const response = await api('/applications', { method: 'POST', body: {
        name: name + config.nameSuffix, type: 'Native', isThirdParty: true,
        description: 'Registered by the client itself (RFC 7591)',
        oidcClientMetadata: { redirectUris, postLogoutRedirectUris: [] },
      } })
      if (!response.ok) throw new Error('login service refused the new client: HTTP ' + response.status + ' ' + (await response.text()).slice(0, 300))
      const { id } = await response.json()
      if (!id) throw new Error('login service returned no client id')
      if (config.userScopes.length || config.resourceScopes.length) {
        const granted = await api('/applications/' + encodeURIComponent(id) + '/user-consent-scopes', { method: 'POST',
          body: { ...(config.userScopes.length && { userScopes: config.userScopes }), ...(config.resourceScopes.length && { resourceScopes: config.resourceScopes }) } })
        if (!granted.ok) throw new Error('login service refused the client\'s permissions: HTTP ' + granted.status + ' ' + (await granted.text()).slice(0, 300))
      }
      return id
    },
    /** False once an administrator has deleted the client in the login service. */
    async exists(id) {
      const response = await api('/applications/' + encodeURIComponent(id))
      if (response.status === 404) return false
      if (!response.ok) throw new Error('login service: HTTP ' + response.status)
      return true
    },
  }
}

/** The request handler. `clients` is logtoClients() or a stand-in with the same three functions. */
export function createRegisterApp(config, { clients = logtoClients(config), now = () => Date.now(), log = line => console.log(JSON.stringify(line)) } = {}) {
  const file = config.stateDir && join(config.stateDir, 'clients.json')
  let known = null
  const load = async () => (known ??= file ? await readFile(file, 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return {}; throw error }) : {})
  async function save() {
    if (!file) return
    await mkdir(config.stateDir, { recursive: true, mode: 0o700 })
    await writeFile(file + '.new', JSON.stringify(known, null, 1) + '\n', { mode: 0o600 })
    await rename(file + '.new', file)
  }
  // One registration at a time: two identical requests arriving together must not make two clients.
  let queue = Promise.resolve()
  const serial = job => { const run = queue.then(job, job); queue = run.catch(() => {}); return run }

  // New clients per address in the current hour, and requests of any kind per address per minute. Memory only.
  const windows = { hour: { start: now(), length: 3600_000, seen: new Map() }, minute: { start: now(), length: 60_000, seen: new Map() } }
  function count(which, caller, add = 1) {
    const w = windows[which]
    if (now() - w.start >= w.length) { w.start = now(); w.seen = new Map() }
    const n = (w.seen.get(caller) || 0) + add
    w.seen.set(caller, n)
    return { n, wait: Math.ceil((w.start + w.length - now()) / 1000) }
  }
  // The proxy in front sets X-Real-IP; without one the connection's own address counts.
  const callerOf = req => String(req.headers['x-real-ip'] || req.socket.remoteAddress || 'unknown').slice(0, 64)

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...CORS, ...headers })
    res.end(JSON.stringify(body))
  }
  async function readJson(req) {
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) throw bad('invalid_client_metadata', 'Send the registration as application/json')
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY) throw new RegisterError(413, 'invalid_client_metadata', 'The registration is too large (limit ' + MAX_BODY + ' bytes)')
      chunks.push(chunk)
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw bad('invalid_client_metadata', 'The request body is not valid JSON') }
  }

  async function register(req, res) {
    const caller = callerOf(req)
    const busy = count('minute', caller)
    if (busy.n > 30) throw new RegisterError(429, 'temporarily_unavailable', 'Too many requests. Try again in ' + busy.wait + ' seconds.', { 'Retry-After': String(busy.wait) })
    if (!config.management) throw new RegisterError(503, 'temporarily_unavailable', 'Registration is not set up on this server')
    const request = checkRequest(await readJson(req), config)
    const { entry, reused } = await serial(async () => {
      const all = await load()
      const found = all[request.key]
      if (found && await clients.exists(found.client_id)) {
        found.last = new Date(now()).toISOString(); found.n = (found.n || 1) + 1
        await save()
        return { entry: found, reused: true }
      }
      if (!found && Object.keys(all).length >= config.max) throw new RegisterError(503, 'temporarily_unavailable', 'This server is not taking new client registrations for now')
      // Counted only when a client is really about to be made, and before it is.
      const made = count('hour', caller, 0)
      if (made.n >= config.perHour) throw new RegisterError(429, 'temporarily_unavailable', 'Too many new clients from this address. Try again in ' + made.wait + ' seconds.', { 'Retry-After': String(made.wait) })
      const id = await clients.create(request)
      count('hour', caller)
      const created = new Date(now()).toISOString()
      all[request.key] = { client_id: id, name: request.name, redirect_uris: request.redirectUris, created, last: created, n: 1 }
      await save()
      return { entry: all[request.key], reused: false }
    })
    log({ ts: new Date(now()).toISOString(), event: 'register', reused, client_id: entry.client_id, name: request.name,
      redirect: request.redirectUris.map(uri => { const u = new URL(uri); return u.protocol + '//' + u.host }), ip: caller, ua: String(req.headers['user-agent'] || '').slice(0, 120) })
    send(res, 201, answerOf(entry, request))
  }

  const registerPath = new URL(config.registerUrl).pathname
  return async function handle(req, res) {
    try {
      const { pathname } = new URL(req.url, 'http://local')
      if (pathname === '/healthz') return send(res, 200, { ok: true, registration: Boolean(config.management), clients: Object.keys(await load()).length, max: config.max })
      if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end() }
      if (pathname === '/.well-known/oauth-authorization-server' || pathname.startsWith('/.well-known/oauth-authorization-server/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new RegisterError(405, 'invalid_request', 'Use GET', { Allow: 'GET' })
        let upstream
        try { upstream = await clients.metadata() } catch (error) {
          console.error('metadata: ' + error.message)
          throw new RegisterError(502, 'temporarily_unavailable', 'The sign-in service did not answer')
        }
        return send(res, 200, { ...upstream, ...(config.management && { registration_endpoint: config.registerUrl }) }, { 'Cache-Control': 'public, max-age=300' })
      }
      if (pathname === registerPath) {
        if (req.method !== 'POST') throw new RegisterError(405, 'invalid_request', 'Use POST', { Allow: 'POST' })
        return await register(req, res)
      }
      throw new RegisterError(404, 'invalid_request', 'Not found')
    } catch (error) {
      if (res.headersSent) return res.end()
      if (error instanceof RegisterError) return send(res, error.status, { error: error.error, error_description: error.message }, error.headers)
      // What went wrong inside (the login service's answer may quote settings) stays in the log.
      console.error('registration failed: ' + (error?.stack || error))
      send(res, 502, { error: 'temporarily_unavailable', error_description: 'The sign-in service could not register the client. Try again shortly.' })
    }
  }
}

/** `node register.mjs --port 8733`: listens until the process is told to stop. */
export async function listen({ port = '8733', host = '127.0.0.1' } = {}, env = process.env) {
  const config = registerConfig(env)
  if (!config.stateDir) throw new Error('FPR_REGISTER_STATE_DIR is required (the list of registered clients is kept there)')
  config.stateDir = resolve(config.stateDir)
  const server = http.createServer(createRegisterApp(config))
  server.requestTimeout = 30_000
  server.headersTimeout = 15_000
  await new Promise((ok, fail) => server.once('error', fail).listen(Number(port), host, ok))
  console.error('client registration: http://' + host + ':' + server.address().port + '  (issuer ' + config.issuer + ', registration ' + (config.management ? 'on, at ' + config.registerUrl : 'off: no management app set') + ')')
  const stop = () => { server.close(() => process.exit(0)); server.closeIdleConnections?.() }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  return { listening: true, server }
}

if (isEntry(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { port: { type: 'string' }, host: { type: 'string' } } })
    await listen(values)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
