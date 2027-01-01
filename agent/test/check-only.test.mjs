// node --test agent/test/check-only.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { SignJWT, createLocalJWKSet } from 'jose'
import { createAuth, SESSION_AUDIENCE, SESSION_COOKIE } from '../auth.mjs'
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
