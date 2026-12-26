import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { SignJWT, generateKeyPair, createLocalJWKSet, exportJWK } from 'jose'
import { createApp } from '../http.mjs'
import { createUsageLog, report, AUTH_REQUIRED } from '../usage.mjs'
import { createAuth, authConfig, resourceOf } from '../auth.mjs'
import { fixture } from './fixture.mjs'

const ISSUER = 'https://auth.example.test/oidc'
const SITE_MCP = resourceOf('/mcp')

// One key pair signs the good tokens; another, unknown to the endpoint, signs the forged ones.
const good = await generateKeyPair('ES384')
const forged = await generateKeyPair('ES384')
const keySet = createLocalJWKSet({ keys: [{ ...(await exportJWK(good.publicKey)), kid: 'k1', alg: 'ES384' }] })
const sign = (claims = {}, { key = good.privateKey, exp = '1h', aud = SITE_MCP, iss = ISSUER } = {}) =>
  new SignJWT({ client_id: 'https://claude.ai/oauth/claude-code-client-metadata', ...claims })
    .setProtectedHeader({ alg: 'ES384', kid: 'k1' }).setIssuer(iss).setAudience(aud).setSubject(claims.sub || 'user_a')
    .setIssuedAt().setExpirationTime(exp).sign(key)

async function start(t, mode, { perMinute } = {}) {
  const { get } = fixture()
  const logDir = mkdtempSync(join(tmpdir(), 'radar-auth-log-'))
  const stateDir = mkdtempSync(join(tmpdir(), 'radar-auth-state-'))
  const usage = createUsageLog({ dir: logDir })
  const auth = createAuth({ mode, issuer: ISSUER, stateDir }, { keySet })
  const server = http.createServer(createApp(get, { usage, auth, ...(perMinute && { perMinute }) }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const call = async (path, { token, method = 'GET', body } = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(token && { authorization: 'Bearer ' + token }), ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) })
    return { status: r.status, headers: r.headers, body: await r.json() }
  }
  const logged = async () => {
    await usage.flush()
    return readdirSync(logDir).filter(f => f.startsWith('usage-')).flatMap(f => readFileSync(join(logDir, f), 'utf8').trim().split('\n').map(l => JSON.parse(l)))
  }
  return { call, logged, logDir, stateDir, auth }
}

const PAPERS = '/api/v1/search_papers?q=LLM'

test('off: nothing changes, a token is ignored and no account is kept', async t => {
  const { call, logged } = await start(t, 'off')
  assert.equal((await call(PAPERS)).status, 200)
  assert.equal((await call(PAPERS, { token: 'garbage' })).status, 200)
  assert.equal((await call('/.well-known/oauth-protected-resource')).status, 404)
  assert.equal((await call('/api/v1/')).body.mcp.sign_in, 'none')
  assert.ok((await logged()).every(r => !r.account))
})

test('optional: no token still works; a good token is kept under its account; a bad one is refused', async t => {
  const { call, logged } = await start(t, 'optional')
  assert.equal((await call(PAPERS)).status, 200)
  const ok = await call(PAPERS, { token: await sign({ sub: 'user_a' }) })
  assert.equal(ok.status, 200)
  for (const token of [await sign({}, { exp: '-5m' }), await sign({}, { aud: 'https://other.example/mcp' }), await sign({}, { key: forged.privateKey }), await sign({}, { iss: 'https://evil.example/oidc' }), 'not-a-jwt']) {
    const bad = await call(PAPERS, { token })
    assert.equal(bad.status, 401, 'refused: ' + token.slice(0, 20))
    assert.match(bad.headers.get('www-authenticate'), /^Bearer resource_metadata="https:\/\/quant\.hfthnu\.com\/\.well-known\/oauth-protected-resource\/api\/v1", scope="openid offline_access", error="invalid_token"/)
  }
  const rows = await logged()
  const signed = rows.filter(r => r.account)
  assert.equal(signed.length, 1)
  assert.equal(signed[0].account, 'user_a')
  assert.equal(signed[0].cred, 'oauth')
  assert.equal(signed[0].client_id, 'https://claude.ai/oauth/claude-code-client-metadata')
  assert.equal(rows.filter(r => r.tool === AUTH_REQUIRED && r.reason === 'invalid').length, 5)
  assert.match((await call('/api/v1/')).body.mcp.sign_in, /^optional/)
})

test('required: no token gets 401 with the metadata link and a note in both languages', async t => {
  const { call, logged } = await start(t, 'required')
  const none = await call(PAPERS)
  assert.equal(none.status, 401)
  assert.equal(none.headers.get('www-authenticate'), 'Bearer resource_metadata="https://quant.hfthnu.com/.well-known/oauth-protected-resource/api/v1", scope="openid offline_access"')
  assert.match(none.body.message, /sign in/i)
  assert.match(none.body.message_zh, /登录/)
  // the index and the OpenAPI description stay open so a program can learn how to sign in
  assert.equal((await call('/api/v1/')).status, 200)
  const spec = await call('/api/v1/openapi.json')
  assert.equal(spec.status, 200)
  assert.deepEqual(spec.body.security, [{ bearer: [] }])
  const meta = await call('/.well-known/oauth-protected-resource/mcp')
  assert.equal(meta.status, 200)
  assert.deepEqual(meta.body.authorization_servers, [ISSUER])
  assert.equal(meta.body.resource, 'https://quant.hfthnu.com/mcp')
  // without the scope list Codex asks for every scope the sign-in service lists and is refused
  assert.deepEqual(meta.body.scopes_supported, ['openid', 'offline_access'])
  assert.equal((await call('/.well-known/oauth-protected-resource')).body.resource, 'https://quant.hfthnu.com/mcp')
  assert.equal((await call(PAPERS, { token: await sign() })).status, 200)
  const asked = (await logged()).filter(r => r.tool === AUTH_REQUIRED)
  assert.equal(asked.length, 1)
  assert.equal(asked[0].reason, 'missing')
  assert.ok(asked[0].ip, 'the address is kept to count people who saw the prompt')
})

test('required: the MCP endpoint answers 401 for its own resource', async t => {
  const { call } = await start(t, 'required')
  const r = await call('/mcp', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })
  assert.equal(r.status, 401)
  assert.match(r.headers.get('www-authenticate'), /oauth-protected-resource\/mcp"/)
  const priv = await call('/mcp/private', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })
  assert.match(priv.headers.get('www-authenticate'), /oauth-protected-resource\/mcp\/private"/)
})

test('there are no personal keys: an fpr_ string is just a bad token, and /api/v1/keys is not a route', async t => {
  const { call } = await start(t, 'required')
  assert.equal((await call(PAPERS, { token: 'fpr_' + 'a'.repeat(43) })).status, 401)
  const token = await sign({ sub: 'user_k' })
  assert.equal((await call('/api/v1/keys', { method: 'POST', token, body: { label: 'x' } })).status, 404)
})

test('rate limits count a signed-in caller by account, and the 429 is logged', async t => {
  const { call, logged } = await start(t, 'optional', { perMinute: 2 })
  const a = await sign({ sub: 'user_a' }), b = await sign({ sub: 'user_b' })
  assert.equal((await call(PAPERS, { token: a })).status, 200)
  assert.equal((await call(PAPERS, { token: a })).status, 200)
  assert.equal((await call(PAPERS, { token: a })).status, 429)
  assert.equal((await call(PAPERS, { token: b })).status, 200, 'another account from the same address has its own limit')
  const slowed = (await logged()).filter(r => r.tool === '(rate-limited)')
  assert.deepEqual(slowed.map(r => r.account), ['user_a'])
})

test('entitlements: everyone is free until the billing service writes the file', async t => {
  const stateDir = mkdtempSync(join(tmpdir(), 'radar-auth-ent-'))
  const auth = createAuth({ mode: 'optional', issuer: ISSUER, stateDir }, { keySet, now: () => Date.parse('2027-03-01T00:00:00Z') })
  assert.equal((await auth.entitlementOf('user_a')).plan, 'free')
  writeFileSync(join(stateDir, 'entitlements.json'), JSON.stringify({ accounts: {
    user_a: { plan: 'pro', until: '2027-06-30', calls_per_month: 20000 },
    user_old: { plan: 'pro', until: '2027-01-31' },
  } }))
  const fresh = createAuth({ mode: 'optional', issuer: ISSUER, stateDir }, { keySet, now: () => Date.parse('2027-03-01T00:00:00Z') })
  assert.deepEqual(await fresh.entitlementOf('user_a'), { plan: 'pro', until: '2027-06-30', calls_per_month: 20000, seats: null, org: null })
  assert.equal((await fresh.entitlementOf('user_old')).plan, 'free', 'an expired plan falls back to free')
})

test('settings: off by default, and an issuer is required to turn sign-in on', () => {
  assert.equal(authConfig({}).mode, 'off')
  assert.throws(() => authConfig({ FPR_AUTH_MODE: 'required' }), /FPR_AUTH_ISSUER/)
  assert.throws(() => authConfig({ FPR_AUTH_MODE: 'maybe' }), /must be one of/)
  const c = authConfig({ FPR_AUTH_MODE: 'optional', FPR_AUTH_ISSUER: 'https://auth.hfthnu.com/oidc/' })
  assert.equal(c.issuer, 'https://auth.hfthnu.com/oidc')
  assert.equal(c.jwks, 'https://auth.hfthnu.com/oidc/jwks')
})

test('the report counts signed-in people by account: funnel, institutions, clients, plans, tool quality', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'radar-auth-report-'))
  const row = (ts, fields) => JSON.stringify({ ts, via: 'mcp', client: 'claude-code/2.1.0', args: {}, n: 3, zero: false, ms: 20, ok: true, ids: [], ...fields })
  writeFileSync(join(dir, 'usage-2027-03-01.jsonl'), [
    row('2027-03-01T08:00:00.000Z', { tool: '(connect)', ip: '203.0.113.1' }),
    row('2027-03-01T08:00:01.000Z', { tool: '(auth-required)', ok: false, reason: 'missing', ip: '203.0.113.1' }),
    row('2027-03-01T08:01:00.000Z', { tool: 'search_papers', args: { q: 'alpha' }, account: 'u1', cred: 'oauth', ip: '203.0.113.1' }),
    row('2027-03-01T08:02:00.000Z', { tool: 'search_papers', args: { q: 'beta' }, zero: true, n: 0, ms: 200, account: 'u1', cred: 'oauth', ip: '203.0.113.1' }),
    row('2027-03-01T09:00:00.000Z', { tool: 'discover_papers', client: 'codex/1.0', account: 'u2', cred: 'oauth', ip: '198.51.100.7' }),
  ].join('\n') + '\n')
  writeFileSync(join(dir, 'usage-2027-03-02.jsonl'), row('2027-03-02T08:00:00.000Z', { tool: 'search_papers', account: 'u1', cred: 'oauth', ip: '203.0.113.1' }) + '\n')
  const data = await report(dir, { days: 7, now: new Date('2027-03-02T12:00:00Z'),
    profiles: { accounts: { u1: { email: 'a@hnu.edu.cn', affiliation: '湖南大学' }, u2: { email: 'b@hnu.edu.cn' } } },
    entitlements: { accounts: { u2: { plan: 'lab', until: '2027-12-31' } } } })
  const a = data.accounts
  assert.equal(a.totals.accounts, 2)
  assert.equal(a.totals.new_accounts, 2)
  assert.equal(a.totals.returning, 1)
  // connected: 203.0.113.1 (connect + prompt) and 198.51.100.7 (u2's first call); prompted: one address
  assert.deepEqual(a.funnel.map(s => s.n), [2, 1, 2, 1, 0])
  assert.deepEqual(data.orgs, [{ domain: 'hnu.edu.cn', accounts: 2, calls: 4 }])
  assert.deepEqual(Object.fromEntries(a.plans.map(p => [p.plan, p.n])), { free: 1, lab: 1 })
  assert.equal(data.accounts_list[0].email, 'a@hnu.edu.cn')
  assert.equal(data.accounts_list[0].calls, 3)
  const sp = data.tool_quality.find(t => t.tool === 'search_papers')
  assert.equal(sp.calls, 3); assert.equal(sp.users, 1); assert.equal(sp.p95_ms, 200)
  // events are not calls
  assert.equal(data.totals.calls, 4)
})

test('deep paging is marked bulk, and an account called from many addresses at once is listed', async () => {
  const { entry, BULK_OFFSET, SHARED_ADDRESSES } = await import('../usage.mjs')
  assert.equal(entry({ tool: 'search_papers', args: { q: 'x', offset: BULK_OFFSET }, result: { total: 3, items: [] }, ms: 1 }).bulk, true)
  assert.equal(entry({ tool: 'search_papers', args: { q: 'x', offset: 20 }, result: { total: 3, items: [] }, ms: 1 }).bulk, undefined)

  const dir = mkdtempSync(join(tmpdir(), 'radar-misuse-'))
  const row = (ts, fields) => JSON.stringify({ ts, via: 'mcp', client: 'codex/1.0', tool: 'search_papers', args: {}, n: 20, zero: false, ms: 5, ok: true, ids: [], cred: 'oauth', ...fields })
  const ids = Array.from({ length: 20 }, (_, i) => 'p' + i)
  const lines = []
  // u1 pages through 60 pages in a day: 1,200 rows, the later pages bulk
  for (let i = 0; i < 60; i++) lines.push(row('2027-03-01T08:' + String(i).padStart(2, '0') + ':00.000Z', { account: 'u1', ip: '203.0.113.1', args: { q: 'alpha', offset: i * 20 }, ids, ...(i * 20 >= BULK_OFFSET && { bulk: true }) }))
  // u2: one call each from SHARED_ADDRESSES addresses within five minutes
  for (let i = 0; i < SHARED_ADDRESSES; i++) lines.push(row('2027-03-01T09:0' + i + ':00.000Z', { account: 'u2', ip: '198.51.100.' + (i + 1) }))
  // u3 on Claude's web connector: many Claude server addresses count as one
  for (let i = 0; i < 8; i++) lines.push(row('2027-03-01T10:0' + i + ':00.000Z', { account: 'u3', ip: '160.79.106.' + (i + 10), cred: 'oauth' }))
  writeFileSync(join(dir, 'usage-2027-03-01.jsonl'), lines.join('\n') + '\n')
  const data = await report(dir, { days: 7, now: new Date('2027-03-01T12:00:00Z'), profiles: { accounts: { u1: { email: 'a@hnu.edu.cn' } } }, entitlements: {} })
  assert.deepEqual(data.misuse_bulk.map(b => [b.email, b.rows, b.paged, b.bulk_calls]), [['a@hnu.edu.cn', 1200, 59, 55]])
  assert.deepEqual(data.misuse_shared.map(s => [s.account, s.addresses]), [['u2', SHARED_ADDRESSES]])
  assert.equal(data.accounts.totals.bulk_accounts, 1)
  assert.equal(data.accounts.totals.shared_accounts, 1)
  assert.equal(data.accounts_list.find(a => a.account === 'u1').flags, '批量取数')
  assert.equal(data.accounts_list.find(a => a.account === 'u3').flags, null)
})

test('FPR_PUBLIC_URL moves the metadata and the audiences to a test server', async () => {
  const { execFileSync } = await import('node:child_process')
  const out = execFileSync(process.execPath, ['--input-type=module', '-e',
    "const a = await import('./auth.mjs'); console.log(JSON.stringify([a.SITE, a.protectedResource({ issuer: 'https://auth.example/oidc' }, '/mcp').resource, a.metadataUrl('/mcp')]))"],
    { cwd: new URL('..', import.meta.url), env: { ...process.env, FPR_PUBLIC_URL: 'https://test.example/' } })
  assert.deepEqual(JSON.parse(out), ['https://test.example', 'https://test.example/mcp', 'https://test.example/.well-known/oauth-protected-resource/mcp'])
})
