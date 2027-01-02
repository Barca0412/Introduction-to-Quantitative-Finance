// node --test agent/test/check-only.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { SignJWT, createLocalJWKSet } from 'jose'
import { createAuth, endedSessions, accountMark, SESSION_AUDIENCE, SESSION_COOKIE } from '../auth.mjs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../http.mjs'
import { createUsageLog } from '../usage.mjs'
import { createCheckApp } from '../check-only.mjs'
import * as accountNames from '../account.mjs'

const ACCOUNT_URL = 'https://site.example.test/account'

async function start(t, handler) {
  const server = http.createServer(handler)
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  return 'http://127.0.0.1:' + server.address().port
}

test('the stand-in answers /check exactly as the endpoint does, and nothing else', async t => {
  const site = await accountNames.sessionKey('')
  const auth = createAuth({ mode: 'off', session: { jwks: 'unused', issuer: ACCOUNT_URL } }, { sessionKeySet: createLocalJWKSet(site.jwks) })
  const backup = await start(t, createCheckApp(auth))
  const main = await start(t, createApp(async () => ({}), { usage: createUsageLog(), auth }))
  const session = (claims, { expires = '1h', issuer = ACCOUNT_URL, audience = SESSION_AUDIENCE } = {}) =>
    new SignJWT(claims).setProtectedHeader({ alg: 'ES256', kid: site.kid }).setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expires).sign(site.privateKey)
  const ask = async (base, cookie, extra = {}) => {
    const r = await fetch(base + '/check', { headers: { ...(cookie && { cookie }), ...extra } })
    return { status: r.status, account: r.headers.get('x-account-id'), email: r.headers.get('x-account-email'), text: await r.text() }
  }
  const cookies = [
    SESSION_COOKIE + '=' + await session({ sub: 'user_a', email: 'reader@example.com' }),
    'a=b; ' + SESSION_COOKIE + '=' + await session({ sub: 'user_b' }),
    '',
    SESSION_COOKIE + '=not-a-token',
    SESSION_COOKIE + '=' + await session({ sub: 'user_a' }, { expires: '-1h' }),
    SESSION_COOKIE + '=' + await session({ sub: 'user_a' }, { issuer: 'https://elsewhere.example.test' }),
    SESSION_COOKIE + '=' + await session({ sub: 'user_a' }, { audience: 'other' }),
    SESSION_COOKIE + '=' + await session({ sub: 'bad id' }),
    SESSION_COOKIE + '=' + await session({ sub: 'user_a', email: 'a b@example.com' }),
  ]
  const statuses = []
  for (const cookie of cookies) {
    const answer = await ask(backup, cookie)
    assert.deepEqual(answer, await ask(main, cookie), cookie.slice(0, 30))
    statuses.push(answer.status)
  }
  assert.deepEqual(statuses, [204, 204, 401, 401, 401, 401, 401, 401, 204])
  assert.deepEqual(await ask(backup, cookies[0]), { status: 204, account: 'user_a', email: 'reader@example.com', text: '' })
  // Headers a caller makes up do not count.
  assert.deepEqual(await ask(backup, '', { 'x-account-id': 'user_a' }), { status: 401, account: null, email: null, text: '' })
  // It serves nothing else.
  for (const path of ['/', '/mcp', '/files-quota/today', '/check/x', '/api/v1/files/quota']) assert.equal((await fetch(backup + path)).status, 404, path)
  assert.equal((await fetch(backup + '/check', { method: 'POST' })).status, 404)
  assert.equal((await fetch(backup + '/healthz')).status, 200)
  assert.equal((await fetch(backup + '/check?x=1', { headers: { cookie: cookies[0] } })).status, 204)
})

test('a suspended account is refused although its cookie is still good, and no list at all is an error, not a pass', async t => {
  const site = await accountNames.sessionKey('')
  const session = sub => new SignJWT({ sub }).setProtectedHeader({ alg: 'ES256', kid: site.kid }).setIssuer(ACCOUNT_URL).setAudience(SESSION_AUDIENCE).setIssuedAt().setExpirationTime('1h').sign(site.privateKey)
  const cookie = async sub => ({ cookie: SESSION_COOKIE + '=' + await session(sub) })
  // The account service's list: what it answers, or that it is down.
  const service = { down: false, accounts: [accountMark('user_gone')], asked: 0 }
  const get = async () => {
    service.asked += 1
    if (service.down) throw new Error('connect ECONNREFUSED')
    return new Response(JSON.stringify({ accounts: service.accounts }), { headers: { 'content-type': 'application/json' } })
  }
  const clock = { now: Date.parse('2027-01-10T00:00:00Z') }
  const stateDir = mkdtempSync(join(tmpdir(), 'ended-'))
  const make = () => createAuth({ mode: 'off', stateDir, session: { jwks: 'unused', issuer: ACCOUNT_URL, ended: 'https://site.example.test/account/api/ended' } },
    { sessionKeySet: createLocalJWKSet(site.jwks), fetch: get, now: () => clock.now })
  const silent = console.error
  console.error = () => {}
  t.after(() => { console.error = silent })

  const auth = make()
  const backup = await start(t, createCheckApp(auth))
  const main = await start(t, createApp(async () => ({}), { usage: createUsageLog(), auth }))
  for (const base of [backup, main]) {
    assert.equal((await fetch(base + '/check', { headers: await cookie('user_a') })).status, 204, 'an account in good standing')
    assert.equal((await fetch(base + '/check', { headers: await cookie('user_gone') })).status, 401, 'a suspended one')
    assert.equal((await fetch(base + '/check')).status, 401, 'no cookie: the list is not even asked for')
  }
  assert.equal(service.asked, 1, 'asked once, not at every request')

  // Suspended a moment ago: known within five minutes.
  service.accounts = [accountMark('user_gone'), accountMark('user_a')]
  assert.equal((await fetch(main + '/check', { headers: await cookie('user_a') })).status, 204)
  clock.now += 301_000
  await fetch(main + '/check', { headers: await cookie('user_b') })   // this request starts the refresh
  await new Promise(done => setTimeout(done, 20))
  assert.equal((await fetch(main + '/check', { headers: await cookie('user_a') })).status, 401)

  // The account service is down: the last list stands.
  service.down = true
  clock.now += 301_000
  assert.equal((await fetch(main + '/check', { headers: await cookie('user_b') })).status, 204)
  assert.equal((await fetch(main + '/check', { headers: await cookie('user_a') })).status, 401)

  // Restarted while it is down: the list kept on disk stands.
  const restarted = await start(t, createCheckApp(make()))
  assert.equal((await fetch(restarted + '/check', { headers: await cookie('user_b') })).status, 204)
  assert.equal((await fetch(restarted + '/check', { headers: await cookie('user_gone') })).status, 401)

  // Never read and nothing on disk: an error, which nginx turns into a refusal. Never 204.
  const fresh = createAuth({ mode: 'off', session: { jwks: 'unused', issuer: ACCOUNT_URL, ended: 'https://site.example.test/account/api/ended' } },
    { sessionKeySet: createLocalJWKSet(site.jwks), fetch: get, now: () => clock.now })
  for (const app of [createCheckApp(fresh), createApp(async () => ({}), { usage: createUsageLog(), auth: fresh })]) {
    const base = await start(t, app)
    const answer = await fetch(base + '/check', { headers: await cookie('user_b') })
    assert.ok(answer.status >= 500, 'status ' + answer.status)
    assert.equal(answer.headers.get('x-account-id'), null)
  }
  // A list that is not a list is no list.
  const odd = endedSessions('https://x.example.test/ended', { fetch: async () => new Response(JSON.stringify({ accounts: ['user_a'] })), log: () => {} })
  await assert.rejects(odd.has('user_a'), /could not be read/)
})

test('without FPR_SESSION_ENDED sessions are checked as before', async () => {
  const { authConfig } = await import('../auth.mjs')
  assert.equal(authConfig({ FPR_SESSION_JWKS: 'https://s/keys', FPR_SESSION_ISSUER: 'https://s/account' }).session.ended, undefined)
  assert.equal(authConfig({ FPR_SESSION_JWKS: 'https://s/keys', FPR_SESSION_ISSUER: 'https://s/account', FPR_SESSION_ENDED: 'https://s/ended' }).session.ended, 'https://s/ended')
})
