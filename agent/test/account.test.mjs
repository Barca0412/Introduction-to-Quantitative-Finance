import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { createLocalJWKSet, jwtVerify, SignJWT, generateKeyPair } from 'jose'
import { createAccountApp, accountConfig, sessionKey, logtoUsers, cleanEmail, cleanProfile, cleanSettings, COOKIE, SESSION_AUDIENCE } from '../account.mjs'

const URL_ = 'https://site.example.test/account'
const ENV = { FPR_AUTH_ISSUER: 'https://auth.example.test/oidc', FPR_ACCOUNT_URL: URL_, FPR_LOGTO_M2M_ID: 'm2m', FPR_LOGTO_M2M_SECRET: 's3cret' }

/** A stand-in for the login service: codes are whatever the test reads from `mailed`. */
function fakeUsers() {
  const mailed = new Map(), accounts = new Map()
  let n = 0
  return {
    mailed, accounts, limited: false,
    add(email, extra = {}) { const user = { id: 'user_' + (++n), primaryEmail: email, name: null, customData: {}, isSuspended: false, ...extra }; accounts.set(user.id, user); return user },
    async sendCode(email) { if (this.limited) return 'limited'; mailed.set(email, String(100000 + mailed.size)); return 'sent' },
    async checkCode(email, code) { return mailed.get(email) === code ? 'ok' : code === '000000' ? 'expired' : 'wrong' },
    async findByEmail(email) { return [...accounts.values()].find(u => u.primaryEmail === email) || null },
    async get(id) { return accounts.get(id) || null },
    async create({ email, role, affiliation, acceptedAt }) { return (await this.findByEmail(email)) || this.add(email, { customData: { role, affiliation, terms_accepted_at: acceptedAt } }) },
    async update(id, { name, role, affiliation }) {
      const user = accounts.get(id); if (!user) return null
      if (name !== undefined) user.name = name
      user.customData = { ...user.customData, ...(role !== undefined && { role }), ...(affiliation !== undefined && { affiliation }) }
      return user
    },
    async setSite(id, site) { const user = accounts.get(id); if (!user) return null; user.customData = { ...user.customData, site }; return user },
    passwords: new Map(),
    async checkPassword(id, password) { return this.passwords.has(id) && this.passwords.get(id) === password ? 'ok' : 'wrong' },
    async hasPassword(id) { return this.passwords.has(id) },
    async passwordPolicy(id, password) { return password === 'password1' ? 'weak' : 'ok' },
    async setPassword(id, password) { this.passwords.set(id, password); return 'ok' },
  }
}

async function start(t, { env = {}, users = fakeUsers(), clock = { now: Date.parse('2027-01-10T00:00:00Z') } } = {}) {
  const config = accountConfig({ ...ENV, ...env })
  const key = await sessionKey('')
  const events = []
  const server = http.createServer(createAccountApp(config, { key, users, now: () => clock.now, log: line => events.push(line) }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port + '/account/api'
  let jar = ''
  const call = async (path, body, { origin, ip = '203.0.113.5', cookie = jar, method = body ? 'POST' : 'GET', type = 'application/json' } = {}) => {
    const r = await fetch(base + path, { method, headers: { 'x-real-ip': ip, ...(cookie && { cookie }), ...(origin && { origin }), ...(body && { 'content-type': type }) }, ...(body && { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
    const set = r.headers.get('set-cookie')
    if (set) jar = set.startsWith(COOKIE + '=;') ? '' : set.split(';')[0]
    return { status: r.status, headers: r.headers, set, body: r.status === 204 ? null : await r.json() }
  }
  const signIn = async email => { await call('/code', { email }); return call('/verify', { email, code: users.mailed.get(email) }) }
  return { call, signIn, users, key, config, events, clock, jar: () => jar, forget: () => { jar = '' } }
}

test('a known account signs in with the code and stays signed in', async t => {
  const { call, users, key, events } = await start(t)
  const user = users.add('reader@example.com', { name: 'Reader', customData: { role: 'faculty', affiliation: 'Example University' } })
  assert.deepEqual((await call('/me')).body, { user: null })
  assert.deepEqual((await call('/code', { email: ' Reader@Example.com ' })).body, { ok: true, resend_in: 60 })
  const done = await call('/verify', { email: 'reader@example.com', code: users.mailed.get('reader@example.com') })
  assert.equal(done.status, 200)
  assert.deepEqual(done.body.user, { id: user.id, email: 'reader@example.com', name: 'Reader', role: 'faculty', affiliation: 'Example University' })
  assert.match(done.set, /^iqf_session=[\w.-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/)
  // The session is an ordinary signed token another service can check with the published key.
  const { payload } = await jwtVerify(done.set.split(';')[0].slice(COOKIE.length + 1), createLocalJWKSet(key.jwks), { issuer: URL_, audience: SESSION_AUDIENCE, currentDate: new Date('2027-01-10T00:00:10Z') })
  assert.equal(payload.sub, user.id)
  assert.equal((await call('/me')).body.user.id, user.id)
  assert.deepEqual(events.map(e => e.event), ['code', 'signin'])
  assert.ok(!JSON.stringify(events).includes('reader@'), 'addresses stay out of the log')
})

test('a new address finishes signing up with role, affiliation and the terms; nothing is made before that', async t => {
  const { call, users } = await start(t)
  await call('/code', { email: 'new@example.com' })
  const verified = await call('/verify', { email: 'new@example.com', code: users.mailed.get('new@example.com') })
  assert.equal(verified.body.email, 'new@example.com')
  assert.ok(verified.body.signup)
  assert.equal(verified.set, null)
  assert.equal(users.accounts.size, 0)
  const ticket = verified.body.signup
  assert.equal((await call('/signup', { ticket, role: 'student', affiliation: 'HNU' })).body.error, 'terms_required')
  assert.deepEqual((await call('/signup', { ticket, role: 'boss', affiliation: 'HNU', accept: true })).body, { error: 'profile_invalid', field: 'role' })
  assert.deepEqual((await call('/signup', { ticket, role: 'student', affiliation: '  ', accept: true })).body, { error: 'profile_invalid', field: 'affiliation' })
  assert.equal((await call('/signup', { ticket: 'made.up.ticket', role: 'student', affiliation: 'HNU', accept: true })).body.error, 'ticket_invalid')
  assert.equal(users.accounts.size, 0)
  const made = await call('/signup', { ticket, role: 'student', affiliation: ' Hunan  University ', accept: true })
  assert.equal(made.status, 200)
  assert.equal(made.body.new, true)
  assert.deepEqual({ ...made.body.user, id: null }, { id: null, email: 'new@example.com', name: null, role: 'student', affiliation: 'Hunan University' })
  assert.match(made.set, /^iqf_session=/)
  assert.ok([...users.accounts.values()][0].customData.terms_accepted_at)
  // Using the ticket again does not make a second account.
  await call('/signup', { ticket, role: 'student', affiliation: 'HNU', accept: true })
  assert.equal(users.accounts.size, 1)
})

test('a signup ticket lasts fifteen minutes and a session token is not a ticket', async t => {
  const { call, users, clock } = await start(t)
  await call('/code', { email: 'new@example.com' })
  const ticket = (await call('/verify', { email: 'new@example.com', code: users.mailed.get('new@example.com') })).body.signup
  clock.now += 16 * 60_000
  assert.equal((await call('/signup', { ticket, role: 'student', affiliation: 'HNU', accept: true })).body.error, 'ticket_invalid')
  const known = users.add('reader@example.com')
  const signed = await call('/verify', { email: 'reader@example.com', code: (await call('/code', { email: 'reader@example.com' }), users.mailed.get('reader@example.com')) })
  const session = signed.set.split(';')[0].slice(COOKIE.length + 1)
  assert.equal((await call('/signup', { ticket: session, role: 'student', affiliation: 'HNU', accept: true })).body.error, 'ticket_invalid')
  assert.equal(known.customData.role, undefined)
})

test('wrong, expired and malformed codes are told apart; nine tries in a quarter of an hour stop there', async t => {
  const { call, users } = await start(t)
  users.add('reader@example.com')
  await call('/code', { email: 'reader@example.com' })
  assert.deepEqual((await call('/verify', { email: 'reader@example.com', code: '999999' })).body, { error: 'code_wrong' })
  assert.deepEqual((await call('/verify', { email: 'reader@example.com', code: '000000' })).body, { error: 'code_expired' })
  assert.deepEqual((await call('/verify', { email: 'reader@example.com', code: 'abc' })).body, { error: 'code_wrong' })
  for (let i = 0; i < 6; i++) await call('/verify', { email: 'reader@example.com', code: '999999' })
  const stopped = await call('/verify', { email: 'reader@example.com', code: users.mailed.get('reader@example.com') })
  assert.equal(stopped.status, 429)
  assert.equal(stopped.body.error, 'too_many')
  assert.ok(Number(stopped.headers.get('retry-after')) > 0)
})

test('codes are rationed: one a minute and five an hour for an address, twenty an hour from a network, a ceiling for the day', async t => {
  const { call, users, clock } = await start(t, { env: { FPR_ACCOUNT_MAILS_PER_DAY: '24' } })
  assert.equal((await call('/code', { email: 'a@example.com' })).status, 200)
  const soon = await call('/code', { email: 'a@example.com' })
  assert.equal(soon.status, 429)
  assert.ok(soon.body.retry_in > 0 && soon.body.retry_in <= 60)
  for (let i = 0; i < 4; i++) { clock.now += 61_000; assert.equal((await call('/code', { email: 'a@example.com' })).status, 200) }
  clock.now += 61_000
  assert.equal((await call('/code', { email: 'a@example.com' })).status, 429)   // the sixth in the hour
  for (let i = 0; i < 15; i++) assert.equal((await call('/code', { email: 'b' + i + '@example.com' })).status, 200)
  assert.equal((await call('/code', { email: 'c@example.com' })).status, 429)    // the 21st from this network
  for (let i = 0; i < 4; i++) assert.equal((await call('/code', { email: 'd' + i + '@example.com' }, { ip: '198.51.100.' + i })).status, 200)
  const full = await call('/code', { email: 'e@example.com' }, { ip: '198.51.100.99' })   // the 25th today
  assert.deepEqual([full.status, full.body.error], [503, 'unavailable'])
  assert.equal(users.mailed.size, 20)
  users.limited = true
  clock.now += 25 * 3600_000
  assert.equal((await call('/code', { email: 'f@example.com' })).status, 429)    // the login service's own limit
})

test('the answer to asking for a code does not say whether the address has an account', async t => {
  const { call, users } = await start(t)
  users.add('reader@example.com')
  const known = await call('/code', { email: 'reader@example.com' })
  const unknown = await call('/code', { email: 'nobody@example.com' })
  assert.deepEqual(known.body, unknown.body)
  assert.equal(known.status, unknown.status)
  assert.equal((await call('/code', { email: 'not an address' })).body.error, 'email_invalid')
})

test('the profile can be changed only by the signed-in reader, and only to allowed values', async t => {
  const { call, signIn, users, forget } = await start(t)
  const user = users.add('reader@example.com', { customData: { role: 'student', affiliation: 'HNU' } })
  assert.equal((await call('/profile', { role: 'faculty' })).status, 401)
  await signIn('reader@example.com')
  const changed = await call('/profile', { name: ' Ada  Lovelace ', role: 'faculty', affiliation: 'Example Lab' })
  assert.deepEqual(changed.body.user, { id: user.id, email: 'reader@example.com', name: 'Ada Lovelace', role: 'faculty', affiliation: 'Example Lab' })
  assert.equal((await call('/me')).body.user.role, 'faculty')
  assert.equal((await call('/profile', { role: 'admin' })).status, 400)
  assert.equal((await call('/profile', { email: 'other@example.com' })).body.error, 'profile_invalid')
  assert.equal(user.primaryEmail, 'reader@example.com')
  forget()
  assert.equal((await call('/profile', { role: 'other' })).status, 401)
})

test('signing out ends the session; a forged or foreign cookie is nobody', async t => {
  const { call, signIn, users, jar } = await start(t)
  users.add('reader@example.com')
  await signIn('reader@example.com')
  assert.ok((await call('/me')).body.user)
  const out = await call('/logout', {})
  assert.match(out.set, /^iqf_session=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; Secure$/)
  assert.equal(jar(), '')
  assert.deepEqual((await call('/me')).body, { user: null })
  const other = await generateKeyPair('ES256')
  const forged = await new SignJWT({ sub: 'user_1' }).setProtectedHeader({ alg: 'ES256' }).setIssuer(URL_).setAudience(SESSION_AUDIENCE).setIssuedAt().setExpirationTime('1h').sign(other.privateKey)
  const answer = await call('/me', null, { cookie: COOKIE + '=' + forged })
  assert.deepEqual(answer.body, { user: null })
  assert.match(answer.set, /Max-Age=0/)
})

test('a session lasts thirty days, is extended when used after a day, and ends when the account is suspended or deleted', async t => {
  const { call, signIn, users, clock } = await start(t)
  const user = users.add('reader@example.com')
  await signIn('reader@example.com')
  assert.equal((await call('/me')).set, null)
  clock.now += 2 * 86400_000
  assert.match((await call('/me')).set, /Max-Age=2592000/)       // renewed
  clock.now += 29 * 86400_000
  assert.ok((await call('/me')).body.user, 'still signed in 31 days after the first sign-in, because it was renewed')
  clock.now += 31 * 86400_000
  assert.deepEqual((await call('/me')).body, { user: null })       // unused for a month
  await signIn('reader@example.com')
  clock.now += 61_000
  user.isSuspended = true
  assert.deepEqual((await call('/me')).body, { user: null })
  user.isSuspended = false
  clock.now += 3700_000
  await signIn('reader@example.com')
  users.accounts.delete(user.id)
  clock.now += 61_000
  assert.deepEqual((await call('/me')).body, { user: null })
})

test('a suspended account cannot sign in', async t => {
  const { signIn, users } = await start(t)
  users.add('reader@example.com', { isSuspended: true })
  const refused = await signIn('reader@example.com')
  assert.deepEqual([refused.status, refused.body.error, refused.set], [403, 'suspended', null])
})

test('pages on other sites cannot act for the reader; a listed origin may call with the cookie', async t => {
  const { call, users } = await start(t, { env: { FPR_ACCOUNT_ORIGINS: 'https://quant.example.test', FPR_ACCOUNT_COOKIE_DOMAIN: 'example.test' } })
  users.add('reader@example.com')
  assert.equal((await call('/code', { email: 'reader@example.com' }, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await call('/logout', {}, { origin: 'https://evil.example' })).status, 403)
  const ok = await call('/code', { email: 'reader@example.com' }, { origin: 'https://quant.example.test' })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://quant.example.test')
  assert.equal(ok.headers.get('access-control-allow-credentials'), 'true')
  const own = await call('/verify', { email: 'reader@example.com', code: users.mailed.get('reader@example.com') }, { origin: 'https://site.example.test' })
  assert.match(own.set, /; Secure; Domain=example\.test$/)
  const preflight = await call('/code', null, { method: 'OPTIONS', origin: 'https://quant.example.test' })
  assert.equal(preflight.status, 204)
  assert.equal((await call('/code', null, { method: 'OPTIONS', origin: 'https://evil.example' })).status, 403)
  assert.equal((await call('/me', null, { origin: 'https://evil.example' })).headers.get('access-control-allow-origin'), null)
})

test('requests that are not JSON, too large, or for something that is not there are refused plainly', async t => {
  const { call } = await start(t)
  assert.equal((await call('/code', 'email=a@example.com', { type: 'application/x-www-form-urlencoded' })).body.error, 'bad_request')
  assert.equal((await call('/code', '{not json')).body.error, 'bad_request')
  assert.equal((await call('/code', JSON.stringify({ email: 'a@example.com', pad: 'x'.repeat(9000) }))).status, 413)
  assert.equal((await call('/nothing')).status, 404)
  assert.equal((await call('/code')).status, 404)   // GET
})

test('without the management app nobody can sign in, and the service says so', async t => {
  const config = accountConfig({ FPR_AUTH_ISSUER: ENV.FPR_AUTH_ISSUER, FPR_ACCOUNT_URL: URL_ })
  assert.equal(config.management, null)
  const server = http.createServer(createAccountApp(config, { key: await sessionKey(''), log: () => {} }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  assert.deepEqual(await (await fetch(base + '/healthz')).json(), { ok: true, sign_in: false, issuer: URL_ })
  const r = await fetch(base + '/account/api/code', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"a@example.com"}' })
  assert.deepEqual([r.status, (await r.json()).error], [503, 'unavailable'])
  assert.deepEqual(await (await fetch(base + '/account/api/me')).json(), { user: null })
})

test('the session key is made once, kept private, and published without its secret half', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'radar-account-'))
  const first = await sessionKey(dir), second = await sessionKey(dir)
  assert.equal(first.kid, second.kid)
  assert.equal(statSync(join(dir, 'session-key.json')).mode & 0o777, 0o600)
  assert.ok(JSON.parse(readFileSync(join(dir, 'session-key.json'), 'utf8')).d)
  assert.equal(first.jwks.keys.length, 1)
  assert.equal(first.jwks.keys[0].d, undefined)
  assert.equal(first.jwks.keys[0].alg, 'ES256')
})

test('settings and input checks', () => {
  assert.throws(() => accountConfig({ FPR_ACCOUNT_URL: URL_ }), /FPR_AUTH_ISSUER/)
  assert.throws(() => accountConfig({ FPR_AUTH_ISSUER: ENV.FPR_AUTH_ISSUER }), /FPR_ACCOUNT_URL/)
  assert.throws(() => accountConfig({ ...ENV, FPR_ACCOUNT_SESSION_DAYS: '0' }), /whole number/)
  const config = accountConfig({ ...ENV, FPR_ACCOUNT_ORIGINS: 'https://a.test, https://b.test' })
  assert.deepEqual([...config.origins], ['https://site.example.test', 'https://a.test', 'https://b.test'])
  assert.equal(config.endpoint, 'https://auth.example.test')
  assert.equal(cleanEmail('  A.B+c@Example.COM '), 'a.b+c@example.com')
  for (const bad of ['', 'a@b', 'a b@example.com', 'a@@example.com', '<a@example.com>', 'x'.repeat(130) + '@example.com', 42]) assert.throws(() => cleanEmail(bad), /email_invalid/)
  assert.deepEqual(cleanProfile({ role: 'other', affiliation: 'A\u0000B', name: '<b>x</b>' }), { role: 'other', affiliation: 'A B', name: 'b x /b' })
  assert.throws(() => cleanProfile({ affiliation: 'x'.repeat(101) }), /profile_invalid/)
  assert.deepEqual(cleanProfile({}), {})
})

test('the login-service adapter sends what the management API expects and reads its answers', async () => {
  const seen = []
  const answers = {
    'POST /oidc/token': () => Response.json({ access_token: 'tok', expires_in: 3600 }),
    'POST /api/verification-codes': () => new Response(null, { status: 204 }),
    'POST /api/verification-codes/verify': body => body.verificationCode === '123456' ? new Response(null, { status: 204 })
      : Response.json({ code: body.verificationCode === '111111' ? 'verification_code.expired' : 'verification_code.code_mismatch' }, { status: 400 }),
    'GET /api/users': () => Response.json([{ id: 'u9', primaryEmail: 'Reader@Example.com' }, { id: 'u8', primaryEmail: 'reader@example.com.cn' }]),
    'POST /api/users': () => Response.json({ id: 'u10', primaryEmail: 'new@example.com', customData: { role: 'student' } }),
    'GET /api/users/u9': () => Response.json({ id: 'u9', primaryEmail: 'Reader@Example.com', name: 'R' }),
    'GET /api/users/gone': () => new Response('{}', { status: 404 }),
    'PATCH /api/users/u9': () => Response.json({}),
    'PATCH /api/users/u9/custom-data': () => Response.json({}),
    'POST /api/users/u9/password/verify': body => new Response(body.password === 'right horse' ? null : '{}', { status: body.password === 'right horse' ? 204 : 422 }),
    'GET /api/users/u9/has-password': () => Response.json({ hasPassword: true }),
    'POST /api/sign-in-exp/default/check-password': body => body.password === 'weakweak' ? Response.json({ result: false, issues: [{ code: 'password_rejected.pwned' }] }, { status: 400 }) : Response.json({ result: true }),
    'PATCH /api/users/u9/password': () => Response.json({ id: 'u9', hasPassword: true }),
  }
  const fetchFake = async (url, init = {}) => {
    const u = new URL(url), method = init.method || 'GET'
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body ? Object.fromEntries(init.body) : null
    seen.push({ call: method + ' ' + u.pathname, query: Object.fromEntries(u.searchParams), body, auth: init.headers.authorization })
    return answers[method + ' ' + u.pathname](body)
  }
  const users = logtoUsers(accountConfig(ENV), { fetch: fetchFake })
  const by_ = call => seen.filter(s => s.call === call)
  assert.equal(await users.sendCode('reader@example.com'), 'sent')
  assert.equal(await users.checkCode('reader@example.com', '123456'), 'ok')
  assert.equal(await users.checkCode('reader@example.com', '111111'), 'expired')
  assert.equal(await users.checkCode('reader@example.com', '222222'), 'wrong')
  assert.equal((await users.findByEmail('reader@example.com')).id, 'u9')
  assert.equal(await users.findByEmail('nobody@example.com'), null)
  assert.equal((await users.create({ email: 'new@example.com', role: 'student', affiliation: 'HNU', acceptedAt: '2027-01-10T00:00:00.000Z' })).id, 'u10')
  assert.equal(await users.get('gone'), null)
  assert.equal((await users.update('u9', { name: 'R', role: 'faculty' })).id, 'u9')
  assert.equal(await users.checkPassword('u9', 'right horse'), 'ok')
  assert.equal(await users.checkPassword('u9', 'wrong horse'), 'wrong')
  assert.equal(await users.hasPassword('u9'), true)
  assert.equal(await users.passwordPolicy('u9', 'weakweak'), 'weak')
  assert.equal(await users.passwordPolicy('u9', 'correct battery'), 'ok')
  assert.deepEqual(by_('POST /api/sign-in-exp/default/check-password')[1].body, { password: 'correct battery', userId: 'u9' })
  assert.equal(await users.setPassword('u9', 'correct battery'), 'ok')
  assert.deepEqual(by_('PATCH /api/users/u9/password')[0].body, { password: 'correct battery' })
  const by = call => seen.filter(s => s.call === call)
  assert.equal(by('POST /oidc/token').length, 1, 'the management token is asked for once and reused')
  assert.equal(by('POST /oidc/token')[0].auth, 'Basic ' + Buffer.from('m2m:s3cret').toString('base64'))
  assert.deepEqual(by('POST /api/verification-codes')[0].body, { email: 'reader@example.com' })
  assert.deepEqual(by('POST /api/verification-codes/verify')[0].body, { email: 'reader@example.com', verificationCode: '123456' })
  assert.deepEqual(by('GET /api/users')[0].query, { 'search.primaryEmail': 'reader@example.com', 'mode.primaryEmail': 'exact', page_size: '5' })
  assert.deepEqual(by('POST /api/users')[0].body, { primaryEmail: 'new@example.com', customData: { role: 'student', affiliation: 'HNU', terms_accepted_at: '2027-01-10T00:00:00.000Z', signed_up_on: 'site' } })
  assert.deepEqual(by('PATCH /api/users/u9')[0].body, { name: 'R' })
  assert.deepEqual(by('PATCH /api/users/u9/custom-data')[0].body, { customData: { role: 'faculty' } })
  assert.ok(seen.filter(s => s.call.startsWith('GET /api') || s.call.startsWith('PATCH') || s.call.startsWith('POST /api')).every(s => s.auth === 'Bearer tok'))
})

test('the personal page keeps its settings under customData.site, field by field', async t => {
  const { call, signIn, users, events } = await start(t)
  const user = users.add('reader@example.com', { customData: { role: 'faculty', affiliation: 'Example University' } })
  assert.equal((await call('/settings')).status, 401)
  assert.equal((await call('/settings', { topics: ['d:trading'] })).body.error, 'signed_out')
  await signIn('reader@example.com')
  assert.deepEqual((await call('/settings')).body, { settings: {} })
  const first = await call('/settings', { topics: ['d:trading|t:predict', 'd:trading|t:predict', 't:llm'], language: 'en' })
  assert.deepEqual(first.body, { settings: { topics: ['d:trading|t:predict', 't:llm'], language: 'en' } })
  // A later change replaces only the fields it sends.
  const second = await call('/settings', { follows: { journals: ['jf'] }, reading: [{ href: '/library/read?f=a.pdf', title: ' A ', at: 1.5 }] })
  assert.deepEqual(second.body.settings, { topics: ['d:trading|t:predict', 't:llm'], language: 'en', follows: { journals: ['jf'], events: [] }, reading: [{ href: '/library/read?f=a.pdf', title: 'A', at: 1 }] })
  // Role and affiliation are not touched by settings.
  assert.equal(users.accounts.get(user.id).customData.role, 'faculty')
  assert.deepEqual((await call('/settings')).body.settings, second.body.settings)
  assert.deepEqual(events.at(-1).fields, ['follows', 'reading'])
})

test('settings are checked: unknown fields, too many topics, other sites and bad shapes are refused', async t => {
  const { call, signIn, users } = await start(t)
  users.add('reader@example.com')
  await signIn('reader@example.com')
  const refused = async (body, field) => assert.deepEqual((await call('/settings', body)).body, { error: 'settings_invalid', ...(field && { field }) })
  await refused({}, undefined)
  await refused({ topic: ['d:trading'] }, 'topic')
  await refused({ topics: Array.from({ length: 10 }, (_, i) => 'd:x' + i) }, 'topics')
  await refused({ topics: ['<b>'] }, 'topics')
  await refused({ language: 'fr' }, 'language')
  await refused({ reading: [{ href: 'https://evil.example/x' }] }, 'reading')
  await refused({ reading: [{ href: '//evil.example/x' }] }, 'reading')
  await refused({ follows: ['jf'] }, 'follows')
  await refused({ skills: 'all' }, 'skills')
  await refused({ skills: ['review', 'no-such-skill'] }, 'skills')
  assert.deepEqual((await call('/settings', { skills: ['review', 'factor'] })).body.settings.skills, ['review', 'factor'])
  await refused({ skills: ['review', 'no-such-skill'] }, 'skills')
  assert.deepEqual((await call('/settings', { skills: ['review', 'factor'] })).body.settings.skills, ['review', 'factor'])
  assert.throws(() => cleanSettings({ feeds: Array(31).fill('a') }), { error: 'settings_invalid' })
  // A long reading list fits; anything far beyond it does not.
  const reading = Array.from({ length: 200 }, (_, i) => ({ href: '/paper/' + i, title: 'x'.repeat(200) }))
  assert.equal((await call('/settings', { reading })).body.settings.reading.length, 200)
  assert.equal((await call('/settings', { reading: [...reading, ...reading] })).status, 413)
})

test('a reader with a password signs in with it; a wrong password, an unknown address and no password get the same answer', async t => {
  const { call, users, events } = await start(t)
  const user = users.add('reader@example.com')
  users.passwords.set(user.id, 'correct battery')
  users.add('nopass@example.com')
  for (const [email, password] of [['reader@example.com', 'wrong'], ['nobody@example.com', 'correct battery'], ['nopass@example.com', 'anything at all']]) {
    const r = await call('/password-login', { email, password })
    assert.deepEqual([r.status, r.body, r.set], [400, { error: 'password_wrong' }, null])
  }
  const ok = await call('/password-login', { email: ' Reader@Example.com ', password: 'correct battery' })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.user.id, user.id)
  assert.match(ok.set, /^iqf_session=/)
  assert.equal((await call('/me')).body.user.id, user.id)
  assert.equal(events.at(-1).by, 'password')
  assert.ok(!JSON.stringify(events).includes('battery'), 'passwords stay out of the log')
})

test('password tries are counted: eight an address in a quarter of an hour, thirty a network', async t => {
  const { call, users, clock } = await start(t)
  const user = users.add('reader@example.com')
  users.passwords.set(user.id, 'correct battery')
  for (let i = 0; i < 8; i++) assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'guess ' + i })).status, 400)
  const stopped = await call('/password-login', { email: 'reader@example.com', password: 'correct battery' })
  assert.equal(stopped.status, 429)
  assert.ok(stopped.body.retry_in > 0)
  clock.now += 900_000
  assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'correct battery' }, { ip: '198.51.100.9' })).status, 200)
  for (let i = 0; i < 30; i++) await call('/password-login', { email: 'other' + i + '@example.com', password: 'x' }, { ip: '198.51.100.7' })
  assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'correct battery' }, { ip: '198.51.100.7' })).status, 429)
})

test('setting a password needs the session and a code mailed to the account itself; the policy and the length are checked', async t => {
  const { call, users, signIn, forget } = await start(t)
  const user = users.add('reader@example.com')
  assert.equal((await call('/password')).status, 401)
  assert.equal((await call('/password', { code: '123456', password: 'correct battery' })).status, 401)
  await signIn('reader@example.com')
  assert.deepEqual((await call('/password')).body, { set: false })
  assert.equal((await call('/password', { code: '123456', password: 'short' })).body.error, 'password_weak')
  assert.equal((await call('/password', { code: 'abc', password: 'correct battery' })).body.error, 'code_wrong')
  assert.equal((await call('/password', { code: '999999', password: 'correct battery' })).body.error, 'code_wrong', 'the sign-in code is used up; a fresh one is needed')
  users.mailed.set('reader@example.com', '424242')
  assert.equal((await call('/password', { code: '424242', password: 'password1' })).body.error, 'password_weak')
  assert.equal(users.mailed.get('reader@example.com'), '424242', 'a refused password leaves the code usable')
  const done = await call('/password', { code: '424242', password: 'correct battery' })
  assert.deepEqual([done.status, done.body], [200, { ok: true, set: true }])
  assert.deepEqual((await call('/password')).body, { set: true })
  forget()
  assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'correct battery' })).status, 200)
  assert.equal(users.passwords.get(user.id), 'correct battery')
})
