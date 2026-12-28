import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createRegisterApp, registerConfig, logtoClients, checkRedirect, checkRequest } from '../register.mjs'

const ISSUER = 'https://auth.example.test/oidc'
const SECRET = 'm2m-secret-never-shown'
// What DeepSeek Harness sends: a loopback address with a port that changes and a path of its own.
const harness = (port = 51469) => ({
  client_name: 'DeepSeek Harness', redirect_uris: ['http://127.0.0.1:' + port + '/mcp/oauth/callback/0f3a'],
  grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
})

/** A stand-in for the login service: the token, metadata and application endpoints this service calls. */
async function fakeLogto(t, { issuer = ISSUER } = {}) {
  const seen = { tokens: 0, created: [], scopes: [], apps: new Map(), failCreate: 0 }
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString('utf8')
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (req.url === '/oidc/.well-known/openid-configuration') return json(200, { issuer, authorization_endpoint: issuer + '/auth', token_endpoint: issuer + '/token', client_id_metadata_document_supported: true, code_challenge_methods_supported: ['S256'] })
    if (req.url === '/oidc/token') {
      const expected = 'Basic ' + Buffer.from('m2m-id:' + SECRET).toString('base64')
      if (req.headers.authorization !== expected || !/grant_type=client_credentials/.test(text)) return json(401, { error: 'invalid_client' })
      seen.tokens++
      return json(200, { access_token: 'mgmt-token', expires_in: 3600 })
    }
    if (req.headers.authorization !== 'Bearer mgmt-token') return json(401, {})
    if (req.method === 'POST' && req.url === '/api/applications') {
      if (seen.failCreate) { seen.failCreate--; return json(422, { message: 'refused, settings: ' + SECRET }) }
      const body = JSON.parse(text)
      const id = 'app' + (seen.created.length + 1)
      seen.created.push(body); seen.apps.set(id, body)
      return json(200, { id, secret: 'app-secret-never-returned', ...body })
    }
    const scopes = /^\/api\/applications\/([^/]+)\/user-consent-scopes$/.exec(req.url)
    if (req.method === 'POST' && scopes) { seen.scopes.push({ id: scopes[1], ...JSON.parse(text) }); return json(201, {}) }
    const one = /^\/api\/applications\/([^/]+)$/.exec(req.url)
    if (req.method === 'GET' && one) return seen.apps.has(one[1]) ? json(200, { id: one[1] }) : json(404, {})
    json(404, {})
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  return { seen, endpoint: 'http://127.0.0.1:' + server.address().port }
}

async function start(t, env = {}, { logto, m2m = true } = {}) {
  const login = logto || await fakeLogto(t)
  const stateDir = mkdtempSync(join(tmpdir(), 'radar-register-'))
  const config = registerConfig({ FPR_AUTH_ISSUER: ISSUER, FPR_LOGTO_ENDPOINT: login.endpoint, FPR_REGISTER_STATE_DIR: stateDir,
    ...(m2m && { FPR_LOGTO_M2M_ID: 'm2m-id', FPR_LOGTO_M2M_SECRET: SECRET }), ...env })
  const lines = []
  let clock = Date.parse('2027-01-05T08:00:00Z')
  const now = () => clock
  const server = http.createServer(createRegisterApp(config, { clients: logtoClients(config, { now }), now, log: line => lines.push(line) }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const post = async (body, { ip = '203.0.113.7', type = 'application/json', path = '/connect/register' } = {}) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': type, 'x-real-ip': ip, 'user-agent': 'test-client/1.0' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
    return { status: r.status, headers: r.headers, body: await r.json() }
  }
  const get = async path => { const r = await fetch(base + path); return { status: r.status, headers: r.headers, body: await r.json() } }
  return { post, get, seen: login.seen, lines, stateDir, config, advance: ms => { clock += ms } }
}

test('the metadata is the login service\'s own, plus where to register', async t => {
  const { get } = await start(t)
  const { status, body, headers } = await get('/.well-known/oauth-authorization-server/oidc')
  assert.equal(status, 200)
  assert.equal(body.issuer, ISSUER)
  assert.equal(body.authorization_endpoint, ISSUER + '/auth')
  assert.equal(body.client_id_metadata_document_supported, true)
  assert.equal(body.registration_endpoint, 'https://auth.example.test/connect/register')
  assert.equal(headers.get('access-control-allow-origin'), '*')
})

test('without a management app the metadata promises no registration, and registering says so', async t => {
  const { get, post } = await start(t, {}, { m2m: false })
  assert.equal((await get('/.well-known/oauth-authorization-server/oidc')).body.registration_endpoint, undefined)
  const { status, body } = await post(harness())
  assert.equal(status, 503)
  assert.equal(body.error, 'temporarily_unavailable')
})

test('metadata that names another issuer is not passed on', async t => {
  const logto = await fakeLogto(t, { issuer: 'https://elsewhere.test/oidc' })
  const { get } = await start(t, {}, { logto })
  assert.equal((await get('/.well-known/oauth-authorization-server/oidc')).status, 502)
})

test('a local app registers and gets a public client: no secret, consent page on', async t => {
  const { post, seen, lines, stateDir } = await start(t)
  const { status, body } = await post(harness())
  assert.equal(status, 201)
  assert.equal(body.client_id, 'app1')
  assert.equal(body.token_endpoint_auth_method, 'none')
  assert.deepEqual(body.redirect_uris, harness().redirect_uris)
  assert.deepEqual(body.grant_types, ['authorization_code', 'refresh_token'])
  assert.equal(body.client_id_issued_at, Date.parse('2027-01-05T08:00:00Z') / 1000)
  assert.ok(!JSON.stringify(body).includes('secret'))
  assert.deepEqual(seen.created, [{ name: 'DeepSeek Harness (self-registered)', type: 'Native', isThirdParty: true,
    description: 'Registered by the client itself (RFC 7591)', oidcClientMetadata: { redirectUris: harness().redirect_uris, postLogoutRedirectUris: [] } }])
  assert.equal(seen.scopes.length, 0)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].reused, false)
  assert.deepEqual(lines[0].redirect, ['http://127.0.0.1:51469'])
  assert.equal(lines[0].ip, '203.0.113.7')
  // What is kept on disk: the client and what it asked for, nothing about the caller.
  const kept = Object.values(JSON.parse(readFileSync(join(stateDir, 'clients.json'), 'utf8')))
  assert.equal(kept.length, 1)
  assert.deepEqual(Object.keys(kept[0]).sort(), ['client_id', 'created', 'last', 'n', 'name', 'redirect_uris'])
})

test('the same app on another port gets the same client; the management token is asked for once', async t => {
  const { post, seen, lines } = await start(t)
  const first = await post(harness(51469))
  const again = await post(harness(60211), { ip: '198.51.100.9' })
  assert.equal(again.status, 201)
  assert.equal(again.body.client_id, first.body.client_id)
  assert.deepEqual(again.body.redirect_uris, harness(60211).redirect_uris)
  assert.equal(seen.created.length, 1)
  assert.equal(seen.tokens, 1)
  assert.equal(lines[1].reused, true)
  // Another install has another path, and is another client.
  const other = await post({ ...harness(), redirect_uris: ['http://127.0.0.1:51469/mcp/oauth/callback/9b77'] })
  assert.equal(other.body.client_id, 'app2')
})

test('two identical requests arriving together make one client', async t => {
  const { post, seen } = await start(t)
  const [a, b] = await Promise.all([post(harness()), post(harness())])
  assert.equal(a.body.client_id, b.body.client_id)
  assert.equal(seen.created.length, 1)
})

test('a client deleted in the login service is made again', async t => {
  const { post, seen } = await start(t)
  await post(harness())
  seen.apps.delete('app1')
  const { status, body } = await post(harness())
  assert.equal(status, 201)
  assert.equal(body.client_id, 'app2')
})

test('redirect addresses: local http, an app\'s own scheme and listed https hosts only', async t => {
  const hosts = new Set(['claude.ai'])
  for (const ok of ['http://127.0.0.1:1234/cb', 'http://localhost/cb', 'http://[::1]:8080/cb', 'cursor://anysphere.cursor-mcp/oauth/callback', 'com.example.app:/callback', 'https://claude.ai/api/mcp/auth_callback'])
    assert.equal(checkRedirect(ok, hosts), ok)
  for (const no of ['http://example.com/cb', 'http://127.0.0.1.evil.test/cb', 'https://evil.test/cb', 'https://claude.ai.evil.test/cb', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd',
    'http://127.0.0.1/cb#frag', 'http://user:pw@127.0.0.1/cb', 'not a uri', '', 'http://127.0.0.1/a b', 42, 'x'.repeat(301)])
    assert.throws(() => checkRedirect(no, hosts), { error: 'invalid_redirect_uri' }, String(no).slice(0, 40))
})

test('requests that are refused, with the RFC 7591 error codes', async t => {
  const { post, seen } = await start(t)
  const refused = async (body, status, error, options) => {
    const r = await post(body, options)
    assert.equal(r.status, status, JSON.stringify(body).slice(0, 80))
    assert.equal(r.body.error, error)
    assert.ok(r.body.error_description)
  }
  await refused({}, 400, 'invalid_redirect_uri')
  await refused({ redirect_uris: [] }, 400, 'invalid_redirect_uri')
  await refused({ redirect_uris: ['https://evil.test/cb'] }, 400, 'invalid_redirect_uri')
  await refused({ redirect_uris: Array.from({ length: 6 }, (_, i) => 'http://127.0.0.1/cb' + i) }, 400, 'invalid_redirect_uri')
  await refused({ ...harness(), grant_types: ['client_credentials'] }, 400, 'invalid_client_metadata')
  await refused({ ...harness(), response_types: ['token'] }, 400, 'invalid_client_metadata')
  await refused([harness()], 400, 'invalid_client_metadata')
  await refused('{not json', 400, 'invalid_client_metadata')
  await refused(harness(), 400, 'invalid_client_metadata', { type: 'text/plain' })
  await refused({ ...harness(), client_name: 'x'.repeat(20_000) }, 413, 'invalid_client_metadata')
  assert.equal(seen.created.length, 0)
})

test('the name shown on the consent page is cleaned; a client that asks for a secret still gets a public client', async t => {
  const { post, seen } = await start(t, { FPR_REGISTER_NAME_SUFFIX: '' })
  const { status, body } = await post({ redirect_uris: ['http://localhost:3334/cb'], client_name: '  <b>Claude</b>\u0000\u202e  Code ' + 'y'.repeat(100), token_endpoint_auth_method: 'client_secret_basic' })
  assert.equal(status, 201)
  assert.equal(body.token_endpoint_auth_method, 'none')
  assert.ok(seen.created[0].name.startsWith('b Claude /b Code y'))
  assert.equal(seen.created[0].name.length, 60)
  assert.equal(checkRequest({ redirect_uris: ['http://localhost/cb'] }, { httpsHosts: new Set() }).name, 'MCP client')
})

test('one address may make a few new clients an hour; reuse does not count', async t => {
  const { post, advance } = await start(t, { FPR_REGISTER_PER_HOUR: '2' })
  const fresh = n => ({ ...harness(), redirect_uris: ['http://127.0.0.1/cb/' + n] })
  assert.equal((await post(fresh(1))).status, 201)
  assert.equal((await post(fresh(2))).status, 201)
  const third = await post(fresh(3))
  assert.equal(third.status, 429)
  assert.ok(Number(third.headers.get('retry-after')) > 0)
  assert.equal((await post(fresh(1))).status, 201)                       // already registered: served
  assert.equal((await post(fresh(3), { ip: '198.51.100.9' })).status, 201) // another address: its own allowance
  advance(3600_000)
  assert.equal((await post(fresh(4))).status, 201)
})

test('a flood of requests from one address is refused before anything is read', async t => {
  const { post } = await start(t)
  for (let i = 0; i < 30; i++) await post({})
  const r = await post(harness())
  assert.equal(r.status, 429)
  assert.equal((await post(harness(), { ip: '198.51.100.9' })).status, 201)
})

test('the total is capped', async t => {
  const { post } = await start(t, { FPR_REGISTER_MAX: '1' })
  assert.equal((await post(harness())).status, 201)
  const r = await post({ ...harness(), redirect_uris: ['http://127.0.0.1/other'] }, { ip: '198.51.100.9' })
  assert.equal(r.status, 503)
  assert.equal((await post(harness(60000))).status, 201)
})

test('a refusal by the login service is not quoted to the caller, and does not use up the allowance', async t => {
  const { post, seen } = await start(t, { FPR_REGISTER_PER_HOUR: '1' })
  seen.failCreate = 1
  const failed = await post(harness())
  assert.equal(failed.status, 502)
  assert.ok(!JSON.stringify(failed.body).includes(SECRET))
  assert.equal((await post(harness())).status, 201)
})

test('permissions set in the settings are granted to each new client', async t => {
  const { post, seen } = await start(t, { FPR_REGISTER_USER_SCOPES: 'email, profile', FPR_REGISTER_RESOURCE_SCOPES: 'scope_1' })
  await post(harness())
  assert.deepEqual(seen.scopes, [{ id: 'app1', userScopes: ['email', 'profile'], resourceScopes: ['scope_1'] }])
})

test('settings: the issuer is required, numbers must be whole and positive', () => {
  assert.throws(() => registerConfig({}), /FPR_AUTH_ISSUER/)
  assert.throws(() => registerConfig({ FPR_AUTH_ISSUER: ISSUER, FPR_REGISTER_MAX: '0' }), /FPR_REGISTER_MAX/)
  const config = registerConfig({ FPR_AUTH_ISSUER: ISSUER + '/' })
  assert.equal(config.issuer, ISSUER)
  assert.equal(config.endpoint, 'https://auth.example.test')
  assert.equal(config.management, null)
  assert.deepEqual([...config.httpsHosts], ['claude.ai', 'claude.com', 'chatgpt.com'])
})

test('health, unknown paths and the wrong method', async t => {
  const { get, post } = await start(t)
  await post(harness())
  assert.deepEqual((await get('/healthz')).body, { ok: true, registration: true, clients: 1, max: 2000 })
  assert.equal((await get('/connect/register')).status, 405)
  assert.equal((await get('/oidc/auth')).status, 404)
})
