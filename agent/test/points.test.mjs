import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, utimesSync } from 'node:fs'
import { SignJWT, generateKeyPair, createLocalJWKSet, exportJWK } from 'jose'
import { createApp } from '../http.mjs'
import { createUsageLog } from '../usage.mjs'
import { createAuth, resourceOf, SESSION_COOKIE, SESSION_AUDIENCE } from '../auth.mjs'
import * as accountNames from '../account.mjs'
import { createPoints, pointsConfig, costOf, COSTS, GRANT, PointsError } from '../points.mjs'
import { tools } from '../queries.mjs'
import { fixture } from './fixture.mjs'

const ISSUER = 'https://auth.example.test/oidc'
const key = await generateKeyPair('ES384')
const keySet = createLocalJWKSet({ keys: [{ ...(await exportJWK(key.publicKey)), kid: 'k1', alg: 'ES384' }] })
const sign = sub => new SignJWT({ client_id: 'test-client' }).setProtectedHeader({ alg: 'ES384', kid: 'k1' })
  .setIssuer(ISSUER).setAudience(resourceOf('/mcp')).setSubject(sub).setIssuedAt().setExpirationTime('1h').sign(key.privateKey)

async function start(t, { grant = GRANT, mode = 'optional' } = {}) {
  const { get } = fixture()
  const logDir = mkdtempSync(join(tmpdir(), 'radar-points-log-'))
  const stateDir = mkdtempSync(join(tmpdir(), 'radar-points-state-'))
  const usage = createUsageLog({ dir: logDir })
  const auth = createAuth({ mode, issuer: ISSUER, stateDir }, { keySet })
  const points = createPoints({ stateDir, grant })
  const server = http.createServer(createApp(get, { usage, auth, points }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const call = async (path, { token, method = 'GET', body } = {}) => {
    const r = await fetch(base + path, { method, headers: { accept: 'application/json, text/event-stream', ...(token && { authorization: 'Bearer ' + token }), ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) })
    return { status: r.status, headers: r.headers, body: await r.json() }
  }
  const rpc = (method, params, token) => call('/mcp', { method: 'POST', token, body: { jsonrpc: '2.0', id: 1, method, ...(params && { params }) } })
  const logged = async () => {
    await usage.flush()
    return readdirSync(logDir).filter(f => f.startsWith('usage-')).flatMap(f => readFileSync(join(logDir, f), 'utf8').trim().split('\n').map(l => JSON.parse(l)))
  }
  const ledger = () => JSON.parse(readFileSync(join(stateDir, 'points.json'), 'utf8')).accounts
  return { call, rpc, logged, ledger, points, stateDir }
}

test('every tool has a price between 1 and 3, and nothing else is priced; reporting a gap and applying for more are free', () => {
  assert.deepEqual(Object.keys(COSTS).sort(), Object.keys(tools).sort())
  const free = new Set(['report_gap', 'request_quota'])
  for (const [name, cost] of Object.entries(COSTS)) assert.ok(Number.isInteger(cost) && (free.has(name) ? cost === 0 : cost >= 1 && cost <= 3), name)
  assert.equal(costOf('a tool added later'), 1)
})

test('a new account gets 1000 points the first time it is seen; asking for the balance costs nothing', async t => {
  const { call, ledger } = await start(t)
  const token = await sign('user_a')
  const first = await call('/api/v1/account', { token })
  assert.equal(first.status, 200)
  assert.deepEqual(first.body.points, { balance: 1000, granted: 1000, spent: 0, calls: 0 })
  assert.equal(first.body.account, 'user_a')
  assert.deepEqual(first.body.costs, COSTS)
  assert.equal((await call('/api/v1/account', { token })).body.points.balance, 1000)
  assert.equal(ledger().user_a.balance, 1000)
})

test('a successful call takes the tool\'s price; a failed call takes nothing', async t => {
  const { call, logged, ledger } = await start(t)
  const token = await sign('user_a')
  assert.equal((await call('/api/v1/search_papers?q=LLM', { token })).status, 200)      // 1
  assert.equal((await call('/api/v1/discover_papers?question=LLM+factors', { token })).status, 200)   // 2
  assert.equal((await call('/api/v1/get_paper?id=no-such-paper', { token })).status, 404)   // fails: 0
  assert.equal((await call('/api/v1/search_papers?limit=abc', { token })).status, 400)      // bad input: 0
  assert.deepEqual((await call('/api/v1/account', { token })).body.points, { balance: 997, granted: 1000, spent: 3, calls: 2 })
  assert.equal(ledger().user_a.spent, 3)
  const rows = (await logged()).filter(r => r.account === 'user_a')
  assert.deepEqual(rows.map(r => [r.tool, r.ok, r.points ?? null, r.points_left ?? null]), [
    ['search_papers', true, 1, 999], ['discover_papers', true, 2, 997], ['get_paper', false, null, null], ['search_papers', false, null, null]])
})

test('accounts are charged apart, and a caller without a sign-in is not charged', async t => {
  const { call, ledger } = await start(t)
  const a = await sign('user_a'), b = await sign('user_b')
  await call('/api/v1/search_papers?q=LLM', { token: a })
  await call('/api/v1/search_papers?q=LLM', { token: a })
  await call('/api/v1/discover_papers?question=LLM', { token: b })
  assert.equal((await call('/api/v1/search_papers?q=LLM')).status, 200)
  assert.equal(ledger().user_a.balance, 998)
  assert.equal(ledger().user_b.balance, 998)
  assert.deepEqual(Object.keys(ledger()).sort(), ['user_a', 'user_b'])
})

test('an account that cannot pay is told so with 402 before the tool runs, and keeps what it has', async t => {
  const { call, logged } = await start(t, { grant: 3 })
  const token = await sign('user_a')
  assert.equal((await call('/api/v1/discover_papers?question=LLM', { token })).status, 200)   // 3 -> 1
  const refused = await call('/api/v1/discover_papers?question=LLM', { token })              // needs 2, has 1
  assert.equal(refused.status, 402)
  assert.deepEqual(refused.body.points, { cost: 2, balance: 1 })
  assert.match(refused.body.error, /Not enough points/)
  assert.match(refused.body.error, /积分不足/)
  assert.equal((await call('/api/v1/search_papers?q=LLM', { token })).status, 200)             // 1 -> 0
  assert.equal((await call('/api/v1/search_papers?q=LLM', { token })).status, 402)
  assert.equal((await call('/api/v1/account', { token })).body.points.balance, 0)
  const row = (await logged()).find(r => r.account === 'user_a' && !r.ok)
  assert.equal(row.points, undefined)
})

test('over MCP: a signed-in client sees get_points, is charged per call and is told when points run out', async t => {
  const { rpc } = await start(t, { grant: 2 })
  const token = await sign('user_a')
  const names = list => list.body.result.tools.map(tool => tool.name)
  assert.ok(!names(await rpc('tools/list')).includes('get_points'))
  assert.equal(names(await rpc('tools/list')).length, Object.keys(tools).length)
  assert.ok(names(await rpc('tools/list', null, token)).includes('get_points'))
  const before = await rpc('tools/call', { name: 'get_points', arguments: {} }, token)
  assert.equal(before.body.result.structuredContent.points.balance, 2)
  const paid = await rpc('tools/call', { name: 'search_papers', arguments: { q: 'LLM' } }, token)
  assert.ok(!paid.body.result.isError)
  const refused = await rpc('tools/call', { name: 'discover_papers', arguments: { question: 'LLM' } }, token)
  assert.equal(refused.body.result.isError, true)
  assert.match(refused.body.result.content[0].text, /Not enough points: this call needs 2 and the account has 1/)
  const after = await rpc('tools/call', { name: 'get_points', arguments: {} }, token)
  assert.deepEqual(after.body.result.structuredContent.points, { balance: 1, granted: 2, spent: 1, calls: 1 })
})

test('the balance needs a sign-in, and the index says what calls cost', async t => {
  const { call } = await start(t)
  const anonymous = await call('/api/v1/account')
  assert.equal(anonymous.status, 401)
  assert.match(anonymous.headers.get('www-authenticate'), /resource_metadata=/)
  const index = (await call('/api/v1/')).body
  assert.equal(index.points.new_account, 1000)
  assert.deepEqual(index.points.costs, COSTS)
  assert.equal(index.tools.length, Object.keys(tools).length)
})

test('without points switched on nothing is charged and there is no account page', async t => {
  const { get } = fixture()
  const stateDir = mkdtempSync(join(tmpdir(), 'radar-points-off-'))
  const auth = createAuth({ mode: 'optional', issuer: ISSUER, stateDir }, { keySet })
  const server = http.createServer(createApp(get, { usage: createUsageLog(), auth }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const headers = { authorization: 'Bearer ' + await sign('user_a') }
  assert.equal((await fetch(base + '/api/v1/search_papers?q=LLM', { headers })).status, 200)
  assert.equal((await fetch(base + '/api/v1/account', { headers })).status, 404)
  assert.equal((await (await fetch(base + '/api/v1/')).json()).points, undefined)
  assert.deepEqual(readdirSync(stateDir).filter(f => f === 'points.json'), [])
})

test('the ledger: calls arriving together are all counted, the file survives a restart, and a hand edit is picked up', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'radar-points-ledger-'))
  const points = createPoints({ stateDir, grant: 100 })
  await Promise.all(Array.from({ length: 20 }, () => points.charge('user_a', 'compare_papers')))   // 20 x 3
  assert.deepEqual(await points.balance('user_a'), { balance: 40, granted: 100, spent: 60, calls: 20 })
  const again = createPoints({ stateDir, grant: 100 })
  assert.equal((await again.balance('user_a')).balance, 40)
  // An administrator tops the account up by editing the file.
  const file = join(stateDir, 'points.json')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  data.accounts.user_a.balance = 500
  writeFileSync(file, JSON.stringify(data))
  utimesSync(file, new Date(), new Date(Date.now() + 5000))
  const later = createPoints({ stateDir, grant: 100 })
  assert.equal((await later.balance('user_a')).balance, 500)
  await assert.rejects(later.require('user_a', 501), PointsError)
  await later.require('user_a', 500)
})

test('the gift is set by FPR_POINTS_GRANT and must be a whole number', () => {
  assert.equal(pointsConfig({}).grant, 1000)
  assert.equal(pointsConfig({ FPR_POINTS_GRANT: '200' }).grant, 200)
  assert.equal(pointsConfig({ FPR_POINTS_GRANT: '0' }).grant, 0)
  assert.throws(() => pointsConfig({ FPR_POINTS_GRANT: 'many' }), /whole number/)
  assert.throws(() => pointsConfig({ FPR_POINTS_GRANT: '-5' }), /whole number/)
})

test('a reader signed in on the website sees the balance with the session cookie, and cannot call tools with it', async t => {
  assert.deepEqual([SESSION_COOKIE, SESSION_AUDIENCE], [accountNames.COOKIE, accountNames.SESSION_AUDIENCE])
  const { get } = fixture()
  const stateDir = mkdtempSync(join(tmpdir(), 'radar-points-session-'))
  const site = await accountNames.sessionKey('')
  const ACCOUNT_URL = 'https://site.example.test/account'
  const auth = createAuth({ mode: 'required', issuer: ISSUER, stateDir, session: { jwks: 'unused', issuer: ACCOUNT_URL } }, { keySet, sessionKeySet: createLocalJWKSet(site.jwks) })
  const points = createPoints({ stateDir })
  const server = http.createServer(createApp(get, { usage: createUsageLog(), auth, points }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const session = (claims = {}, { audience = SESSION_AUDIENCE, issuer = ACCOUNT_URL, signer = site.privateKey } = {}) =>
    new SignJWT({ sub: 'user_a', ...claims }).setProtectedHeader({ alg: 'ES256', kid: site.kid }).setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime('1h').sign(signer)
  const ask = async (path, cookie) => { const r = await fetch(base + path, { headers: { cookie } }); return { status: r.status, body: await r.json() } }
  const good = 'theme=dark; ' + SESSION_COOKIE + '=' + await session()
  const seen = await ask('/api/v1/account', good)
  assert.equal(seen.status, 200)
  assert.deepEqual([seen.body.account, seen.body.points.balance], ['user_a', 1000])
  // The same balance an AI client's token sees.
  await fetch(base + '/api/v1/search_papers?q=LLM', { headers: { authorization: 'Bearer ' + await sign('user_a') } })
  assert.equal((await ask('/api/v1/account', good)).body.points.balance, 999)
  assert.equal((await ask('/api/v1/search_papers?q=LLM', good)).status, 401)
  const other = await generateKeyPair('ES256')
  for (const bad of [await session({}, { audience: 'iqf-signup' }), await session({}, { issuer: 'https://elsewhere.test/account' }), await session({}, { signer: other.privateKey }), 'not-a-token']) {
    assert.equal((await ask('/api/v1/account', SESSION_COOKIE + '=' + bad)).status, 401)
  }
})

test('/check tells the web server whether the reader is signed in on the site, and who it is', async t => {
  const { get } = fixture()
  const site = await accountNames.sessionKey('')
  const ACCOUNT_URL = 'https://site.example.test/account'
  // Works with sign-in for AI clients switched off too: the two are set apart.
  const auth = createAuth({ mode: 'off', session: { jwks: 'unused', issuer: ACCOUNT_URL } }, { sessionKeySet: createLocalJWKSet(site.jwks) })
  const server = http.createServer(createApp(get, { usage: createUsageLog(), auth, allowedHosts: ['quant.example.test'] }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const session = (claims, expires = '1h') => new SignJWT(claims).setProtectedHeader({ alg: 'ES256', kid: site.kid }).setIssuer(ACCOUNT_URL).setAudience(SESSION_AUDIENCE).setIssuedAt().setExpirationTime(expires).sign(site.privateKey)
  const check = async (cookie, extra = {}) => { const r = await fetch(base + '/check', { headers: { ...(cookie && { cookie }), ...extra } }); return { status: r.status, account: r.headers.get('x-account-id'), email: r.headers.get('x-account-email'), text: await r.text() } }
  assert.deepEqual(await check(SESSION_COOKIE + '=' + await session({ sub: 'user_a', email: 'reader@example.com' })), { status: 204, account: 'user_a', email: 'reader@example.com', text: '' })
  assert.deepEqual(await check('a=b; ' + SESSION_COOKIE + '=' + await session({ sub: 'user_b' })), { status: 204, account: 'user_b', email: null, text: '' })
  assert.equal((await check()).status, 401)
  assert.equal((await check(SESSION_COOKIE + '=' + await session({ sub: 'user_a' }, '-1h'))).status, 401)
  // A token for AI clients, or headers a caller makes up, do not count.
  const made = await check('', { authorization: 'Bearer ' + await sign('user_a'), 'x-account-id': 'user_a' })
  assert.deepEqual([made.status, made.account], [401, null])
  // Values that could break a header never reach it.
  assert.equal((await check(SESSION_COOKIE + '=' + await session({ sub: 'bad id' }))).status, 401)
  assert.equal((await check(SESSION_COOKIE + '=' + await session({ sub: 'user_a', email: 'a b@example.com' }))).email, null)
})
