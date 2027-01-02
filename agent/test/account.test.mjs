import { createHmac } from 'node:crypto'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createPoints } from '../points.mjs'
import { createLocalJWKSet, jwtVerify, SignJWT, generateKeyPair } from 'jose'
import { LOGTO_CODE_KEYS, AccountError, createAccountApp, accountConfig, sessionKey, logtoUsers, cleanEmail, sameKey, cleanProfile, cleanSettings, cleanRequest, requestStore, feishuBody, feishuNotifier, requestNotice, signupNotice, pointsReader, REQUEST_LIMITS, ROLES, COOKIE, SESSION_AUDIENCE } from '../account.mjs'
import { pacedNotifier, sendQueue } from '../account-stats.mjs'

const URL_ = 'https://site.example.test/account'

// The service's own timers are unref'd, so they never keep a stopping server alive. In a test nothing
// else is running while one of them is awaited, and Node 20 (what the servers run) ends the file there:
// the test is reported as cancelled. This timer keeps the file going until its tests are done.
const keepAlive = setInterval(() => {}, 1000)
after(() => clearInterval(keepAlive))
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
    async count() { return accounts.size },
    async all() { return [...accounts.values()] },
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

async function start(t, { env = {}, users = fakeUsers(), clock = { now: Date.parse('2027-01-10T00:00:00Z') }, notify, notifySignup, signupWait, wishes, sendWait, alertNotify } = {}) {
  const config = accountConfig({ ...ENV, ...env })
  const key = await sessionKey('')
  const events = []
  const app = createAccountApp(config, { key, users, now: () => clock.now, log: line => events.push(line), ...(notify && { notify }), ...(notifySignup && { notifySignup }), ...(signupWait && { signupWait }), ...(wishes && { wishes }), ...(sendWait && { sendWait }), ...(alertNotify && { alertNotify }) })
  const server = http.createServer(app)
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port + '/account/api'
  let jar = ''
  const call = async (path, body, { origin, ip = '203.0.113.5', cookie = jar, method = body ? 'POST' : 'GET', type = 'application/json', headers = {} } = {}) => {
    const r = await fetch(base + path, { method, headers: { ...headers, 'x-real-ip': ip, ...(cookie && { cookie }), ...(origin && { origin }), ...(body && { 'content-type': type }) }, ...(body && { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
    const set = r.headers.get('set-cookie')
    if (set) jar = set.startsWith(COOKIE + '=;') ? '' : set.split(';')[0]
    return { status: r.status, headers: r.headers, set, body: r.status === 204 ? null : await r.json() }
  }
  const signIn = async email => { await call('/code', { email }); return call('/verify', { email, code: users.mailed.get(email) }) }
  return { call, signIn, users, key, config, events, clock, app, jar: () => jar, forget: () => { jar = '' } }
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

test('a new address finishes signing up once the terms are accepted; role and affiliation, when sent, are checked; nothing is made before that', async t => {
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

test('a new address may sign up with the terms alone: role and affiliation are asked after sign-in', async t => {
  const { call, users } = await start(t)
  await call('/code', { email: 'new@example.com' })
  const ticket = (await call('/verify', { email: 'new@example.com', code: users.mailed.get('new@example.com') })).body.signup
  const made = await call('/signup', { ticket, accept: true })
  assert.equal(made.status, 200)
  assert.deepEqual({ ...made.body.user, id: null }, { id: null, email: 'new@example.com', name: null, role: null, affiliation: null })
  const kept = [...users.accounts.values()][0].customData
  assert.ok(kept.terms_accepted_at)
  assert.equal(kept.role ?? kept.affiliation, undefined)
  // The onboarding's second page then fills them in.
  assert.equal((await call('/profile', { role: 'student', affiliation: 'HNU' })).body.user.role, 'student')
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

test('codes are rationed: one a minute and five an hour for an address, a number an hour from a network, a ceiling for the day', async t => {
  const { call, users, clock } = await start(t, { env: { FPR_ACCOUNT_MAILS_PER_DAY: '20', FPR_ACCOUNT_CODES_PER_ADDRESS_HOUR: '20' } })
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
  const full = await call('/code', { email: 'e@example.com' }, { ip: '198.51.100.99' })   // the 21st address today
  assert.deepEqual([full.status, full.body.error], [429, 'mail_full'])
  assert.ok(Date.parse(full.body.resets_at) > clock.now)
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
  // an address the mail server refuses: 400 email_rejected, which the page words as "this address gets no mail"
  users.sendCode = async () => { throw new AccountError(400, 'email_rejected') }
  const refused = await call('/code', { email: 'refused@example.com' })
  assert.equal(refused.status, 400)
  assert.equal(refused.body.error, 'email_rejected')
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
  // what an input method slips in is put right, as the page does (emailRule.mjs): full-width, 。, spaces
  assert.equal(cleanEmail('１８２５＠ｑｑ．ｃｏｍ'), '1825@qq.com')
  assert.equal(cleanEmail('reader@qq。com'), 'reader@qq.com')
  assert.equal(cleanEmail(' read er@\u200bqq.com '), 'reader@qq.com')
  // and only letters, digits and . _ % + - are taken: mail servers refuse the rest (501 Bad address syntax)
  for (const bad of ['', 'a@b', 'a,b@example.com', 'a@@example.com', '<a@example.com>', '读者@qq.com', 'reader@qq', 'reader@qq.c0m',
    'x'.repeat(130) + '@example.com', 42]) assert.throws(() => cleanEmail(bad), /email_invalid/, String(bad))
  assert.deepEqual(cleanProfile({ role: 'other', affiliation: 'A\u0000B', name: '<b>x</b>' }), { role: 'other', affiliation: 'A B', name: 'b x /b' })
  assert.throws(() => cleanProfile({ affiliation: 'x'.repeat(101) }), /profile_invalid/)
  assert.deepEqual(cleanProfile({}), {})
})

test('the login-service adapter sends what the management API expects and reads its answers', async () => {
  const seen = []
  const answers = {
    'POST /oidc/token': () => Response.json({ access_token: 'tok', expires_in: 3600 }),
    'POST /api/verification-codes': body => body.email === 'refused@example.com'
      ? Response.json({ code: 'connector.general', data: { message: "Can't send mail - all recipients were rejected: 501 Bad address syntax" } }, { status: 400 })
      : body.email === 'full@example.com' ? Response.json({ code: 'connector.general', data: { message: '550 5.4.6 Daily user sending quota exceeded' } }, { status: 400 })
      : body.email === 'odd@example.com' ? Response.json({ code: 'connector.general', data: { message: 'SMTP connection timed out' } }, { status: 400 })
        : new Response(null, { status: 204 }),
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
  // the mail server would not take the address: the reader is told so, not that the service is down (12-30)
  await assert.rejects(users.sendCode('refused@example.com'), (e) => e.status === 400 && e.error === 'email_rejected')
  // the mailbox saying it has sent too much is not the reader's address, although it reads "550 ... user" (12-30)
  await assert.rejects(users.sendCode('full@example.com'), (e) => e.status === 429 && e.error === 'mail_full')
  // any other refusal stays a fault of ours, kept in the log
  await assert.rejects(users.sendCode('odd@example.com'), (e) => !e.status && /HTTP 400 .*timed out/.test(e.message))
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

test('the group is told about password guessing and about several new accounts from one network', async t => {
  const said = []
  const { call, users } = await start(t, { alertNotify: async text => { said.push(text) } })
  for (let i = 0; i < 9; i++) await call('/password-login', { email: 'guess' + i + '@example.com', password: 'x' }, { ip: '198.51.100.30' })
  assert.equal(said.length, 0)
  await call('/password-login', { email: 'guess9@example.com', password: 'x' }, { ip: '198.51.100.30' })
  assert.match(said[0], /^提醒｜注册与服务器\n有人在猜密码：同一个网络一分钟内输错 10 次密码/)
  const join = async email => {
    await call('/code', { email }, { ip: '198.51.100.31' })
    const ticket = (await call('/verify', { email, code: users.mailed.get(email) }, { ip: '198.51.100.31' })).body.signup
    return call('/signup', { ticket, accept: true }, { ip: '198.51.100.31' })
  }
  assert.equal((await join('a@example.com')).status, 200)
  assert.equal((await join('b@example.com')).status, 200)
  assert.equal(said.length, 1)
  assert.equal((await join('c@example.com')).status, 200)
  assert.match(said[1], /同一个网络今天已注册 3 个账号/)
})

test('throwaway mailboxes get no code: the listed domain, a sub-domain of it, any letter case', async t => {
  const { call, users, events } = await start(t)
  for (const email of ['x@guerrillamailblock.com', 'x@mail.GuerrillaMail.com', 'X@SHARKLASERS.COM']) {
    const r = await call('/code', { email })
    assert.deepEqual([r.status, r.body], [400, { error: 'email_disposable' }])
    assert.equal(users.mailed.has(email.trim().toLowerCase()), false, 'nothing is mailed')
  }
  assert.deepEqual([events.at(-1).event, events.at(-1).outcome, events.at(-1).domain], ['code', 'disposable', 'sharklasers.com'])
  // Ordinary, university and company mailboxes are untouched.
  for (const email of ['a@qq.com', 'b@163.com', 'c@gmail.com', 'd@outlook.com', 'e@hnu.edu.cn', 'f@u.nus.edu', 'g@waveworld.org'])
    assert.equal((await call('/code', { email }, { ip: '198.51.100.' + email.length })).status, 200, email)
  const { isDisposable, disposableDomains } = await import('../disposable.mjs')
  assert.ok(disposableDomains().size > 5000)
  assert.equal(isDisposable('a@notguerrillamailblock.com.example'), false)
  assert.equal(isDisposable(''), false)
})

test('password tries are counted: five an address in a quarter of an hour, ten wrong ones a minute and FPR_ACCOUNT_PASSWORD_PER_ADDRESS from a network', async t => {
  const { call, users, clock } = await start(t, { env: { FPR_ACCOUNT_PASSWORD_PER_ADDRESS: '30' } })
  const user = users.add('reader@example.com')
  users.passwords.set(user.id, 'correct battery')
  for (let i = 0; i < 5; i++) assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'guess ' + i })).status, 400)
  const stopped = await call('/password-login', { email: 'reader@example.com', password: 'correct battery' })
  assert.equal(stopped.status, 429)
  assert.ok(stopped.body.retry_in > 0)
  clock.now += 900_000
  assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'correct battery' }, { ip: '198.51.100.9' })).status, 200)
  for (let i = 0; i < 30; i++) await call('/password-login', { email: 'other' + i + '@example.com', password: 'x' }, { ip: '198.51.100.7' })
  assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'correct battery' }, { ip: '198.51.100.7' })).status, 429)
  // Ten wrong passwords in a minute from one network: the next try waits, whatever the address; a minute later it may go on.
  clock.now += 900_000
  for (let i = 0; i < 10; i++) assert.equal((await call('/password-login', { email: 'guess' + i + '@example.com', password: 'x' }, { ip: '198.51.100.20' })).status, 400)
  assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'correct battery' }, { ip: '198.51.100.20' })).status, 429)
  clock.now += 60_000
  assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'correct battery' }, { ip: '198.51.100.20' })).status, 200)
  // Right passwords do not count towards it: a lecture hall signing in from one address is not stopped.
  for (let i = 0; i < 3; i++) assert.equal((await call('/password-login', { email: 'reader@example.com', password: 'correct battery' }, { ip: '198.51.100.21' })).status, 200)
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

test('the purposes asked after the first sign-in are kept with the settings: absent until asked, empty when nothing was chosen', async t => {
  const { call, signIn, users } = await start(t)
  users.add('reader@example.com')
  await signIn('reader@example.com')
  assert.equal('purposes' in (await call('/settings')).body.settings, false)
  assert.deepEqual((await call('/settings', { purposes: [] })).body.settings, { purposes: [] })
  const saved = await call('/settings', { purposes: ['quant', 'empirical', 'quant'], purpose_note: '  做金融科技报道\n ',
    purpose_detail: { quant: { asset: ['options', 'other'], asset_other: ' 外汇 ', freq: [] }, empirical: { field: ['finance'], field_other: '' } } })
  assert.deepEqual(saved.body.settings, { purposes: ['quant', 'empirical'], purpose_note: '做金融科技报道',
    purpose_detail: { quant: { asset: ['options', 'other'], asset_other: '外汇', freq: [] }, empirical: { field: ['finance'] } } })
  const refused = async (body, field) => assert.deepEqual((await call('/settings', body)).body, { error: 'settings_invalid', field })
  // Any number of purposes (12-29: no longer capped at three), as long as each is a known one.
  assert.deepEqual((await call('/settings', { purposes: ['quant', 'ai', 'industry', 'learning'] })).body.settings.purposes, ['quant', 'ai', 'industry', 'learning'])
  // When the overview next reminds the reader to look over what was set for them.
  for (const mark of ['2027-01-05', '2027-02-04+', 'done']) assert.equal((await call('/settings', { setup_nudge: mark })).body.settings.setup_nudge, mark)
  await refused({ setup_nudge: 'soon' }, 'setup_nudge')
  await refused({ purposes: ['core'] }, 'purposes')
  await refused({ purposes: 'quant' }, 'purposes')
  await refused({ purpose_detail: { core: {} } }, 'purpose_detail')
  await refused({ purpose_detail: { quant: { asset: 'options' } } }, 'purpose_detail')
  await refused({ purpose_detail: { quant: { 'Asset!': [] } } }, 'purpose_detail')
  await refused({ purpose_detail: { quant: { asset: ['<b>'] } } }, 'purpose_detail')
  await refused({ purpose_detail: { quant: { asset_other: ['x'] } } }, 'purpose_detail')
  await refused({ purpose_detail: [] }, 'purpose_detail')
  await refused({ purpose_note: 5 }, 'purpose_note')
  assert.equal((await call('/settings', { purpose_note: 'x'.repeat(300) })).body.settings.purpose_note.length, 100)
  assert.equal((await call('/settings', { purpose_detail: { ai: { object_other: '图'.repeat(80) } } })).body.settings.purpose_detail.ai.object_other.length, 30)
})

test('the role may be one of the six offered now, or the old industry', async t => {
  const { call, signIn, users } = await start(t)
  const user = users.add('reader@example.com', { customData: { role: 'industry', affiliation: 'Example Bank' } })
  assert.equal((await signIn('reader@example.com')).body.user.role, 'industry')
  for (const role of ['finance', 'tech', 'public', 'student', 'faculty', 'other', 'industry']) {
    assert.equal((await call('/profile', { role })).body.user.role, role)
    assert.ok(ROLES.includes(role))
  }
  assert.equal((await call('/profile', { role: 'admin' })).body.error, 'profile_invalid')
  assert.equal(users.accounts.get(user.id).customData.affiliation, 'Example Bank')
})

test('a reader asks for something to be built, sees their own requests newest first, and may change or withdraw one only while it waits', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'iqf-requests-'))
  const { call, signIn, users, clock, events, forget } = await start(t, { env: { FPR_ACCOUNT_STATE_DIR: dir } })
  const file = join(dir, 'requests.json')
  const stored = () => JSON.parse(readFileSync(file, 'utf8'))
  const reader = users.add('reader@example.com'), other = users.add('other@example.com')
  assert.equal((await call('/requests')).status, 401)
  assert.equal((await call('/requests', { text: 'x' })).body.error, 'signed_out')
  await signIn('reader@example.com')
  assert.deepEqual((await call('/requests')).body, { requests: [] })
  const first = await call('/requests', { text: '  帮我做事件研究，\nA 股日度数据 ', kind: 'method', ref: ' 现在用二叉树 ' })
  assert.equal(first.status, 200)
  assert.match(first.body.request.id, /^rq_[0-9a-f]{16}$/)
  assert.deepEqual({ ...first.body.request, id: 0 }, { id: 0, created_at: '2027-01-10T00:00:00.000Z', updated_at: '2027-01-10T00:00:00.000Z', text: '帮我做事件研究， A 股日度数据', kind: 'method', ref: '现在用二叉树',
    status: 'received', reason: '', reply: '', skill_ids: [], skill_name: '', live_url: '' })
  // The file says whose it is; the reader's own list does not need to.
  assert.equal(stored().requests[0].account, reader.id)
  assert.equal(stored().requests[0].email, 'reader@example.com')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(readdirSync(dir), ['requests.json'], 'no temporary file is left behind')
  assert.deepEqual(events.at(-1).event, 'request')
  // The same words again within a day: the one that is there, no second record.
  const again = await call('/requests', { text: '帮我做事件研究， A 股日度数据' })
  assert.equal(again.body.duplicate, true)
  assert.equal(again.body.request.id, first.body.request.id)
  clock.now += 60_000
  const second = await call('/requests', { text: '需要 ESG 评级分歧的度量方法' })
  assert.equal(second.body.request.kind, 'other')
  assert.deepEqual((await call('/requests')).body.requests.map(r => r.id), [second.body.request.id, first.body.request.id])
  // Changing: the three fields only, and the time it was changed.
  clock.now += 60_000
  const changed = await call('/requests/update', { id: first.body.request.id, text: '帮我做事件研究', kind: 'pack', ref: '', status: 'live', reply: 'x' })
  assert.deepEqual([changed.body.request.text, changed.body.request.kind, changed.body.request.ref, changed.body.request.status, changed.body.request.reply, changed.body.request.updated_at],
    ['帮我做事件研究', 'pack', '', 'received', '', '2027-01-10T00:02:00.000Z'])
  // Bad input.
  for (const [body, field] of [[{ text: '' }, 'text'], [{ text: 'x'.repeat(REQUEST_LIMITS.text + 1) }, 'text'], [{ text: 'x', kind: 'bug' }, 'kind'], [{ text: 'x', ref: 'r'.repeat(REQUEST_LIMITS.ref + 1) }, 'ref'], [{ text: 'x', ref: 5 }, 'ref']])
    assert.deepEqual((await call('/requests', body)).body, { error: 'request_invalid', field })
  assert.equal((await call('/requests/update', { id: 'rq_nope', text: 'x' })).body.error, 'request_missing')
  // Someone else sees nothing of it and cannot touch it.
  forget()
  await signIn('other@example.com')
  assert.deepEqual((await call('/requests')).body, { requests: [] })
  assert.equal((await call('/requests/update', { id: first.body.request.id, text: 'mine now' })).status, 404)
  assert.equal((await call('/requests/withdraw', { id: first.body.request.id })).status, 404)
  assert.equal(stored().requests.length, 2)
  // Once we have started on it (the file is edited by hand), it can no longer be changed or withdrawn; the edit shows at once.
  const data = stored()
  Object.assign(data.requests.find(r => r.id === first.body.request.id), { status: 'reviewing', reply: '想确认一下样本区间' })
  writeFileSync(file, JSON.stringify(data))
  forget()
  await signIn('reader@example.com')
  const seen = (await call('/requests')).body.requests.find(r => r.id === first.body.request.id)
  assert.deepEqual([seen.status, seen.reply], ['reviewing', '想确认一下样本区间'])
  assert.equal((await call('/requests/update', { id: first.body.request.id, text: 'x' })).body.error, 'request_locked')
  assert.equal((await call('/requests/withdraw', { id: first.body.request.id })).status, 409)
  // Withdrawing deletes the record.
  assert.deepEqual((await call('/requests/withdraw', { id: second.body.request.id })).body, { ok: true })
  assert.deepEqual(stored().requests.map(r => r.id), [first.body.request.id])
  assert.equal(other.id !== reader.id, true)
})

test('requests are rationed: five a day with withdrawn ones counted, ten waiting at once', async t => {
  const { call, signIn, users, clock } = await start(t)
  users.add('reader@example.com')
  await signIn('reader@example.com')
  const ids = []
  for (let i = 0; i < 5; i++) ids.push((await call('/requests', { text: '需求 ' + i })).body.request.id)
  assert.deepEqual((await call('/requests/withdraw', { id: ids[0] })).body, { ok: true })
  const sixth = await call('/requests', { text: '需求 5' })
  assert.deepEqual([sixth.status, sixth.body.error], [429, 'request_daily'])
  clock.now += 86400_000
  for (let i = 5; i < 10; i++) assert.equal((await call('/requests', { text: '需求 ' + i })).status, 200)
  clock.now += 86400_000
  assert.equal((await call('/requests', { text: '需求 10' })).status, 200)   // the tenth waiting
  assert.equal((await call('/requests', { text: '需求 11' })).body.error, 'request_open')
  assert.equal((await call('/requests')).body.requests.length, 10)
})

test('anyone may see which skills came out of requests and when, never who asked or what they wrote', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'iqf-requests-'))
  const { call, signIn, users, forget } = await start(t, { env: { FPR_ACCOUNT_STATE_DIR: dir } })
  users.add('reader@example.com')
  assert.deepEqual((await call('/requests/live')).body, { items: [] })
  await signIn('reader@example.com')
  for (const text of ['secret wish one', 'secret wish two', 'secret wish three', 'secret wish four']) await call('/requests', { text })
  const file = join(dir, 'requests.json'), data = JSON.parse(readFileSync(file, 'utf8'))
  Object.assign(data.requests[0], { status: 'live', skill_name: '事件研究（A 股日度）', live_at: '2027-01-20', live_url: '/resources/method-event-study' })
  Object.assign(data.requests[1], { status: 'live', skill_ids: ['factor', 'risk'], updated_at: '2027-01-12T03:00:00.000Z', live_url: 'javascript:alert(1)' })
  Object.assign(data.requests[2], { status: 'live' })                      // no name: not listed
  Object.assign(data.requests[3], { status: 'declined', reason: '暂不提供', skill_name: '不该出现' })
  writeFileSync(file, JSON.stringify(data))
  forget()
  const live = await call('/requests/live')
  assert.equal(live.headers.get('cache-control'), 'public, max-age=300')
  assert.deepEqual(live.body, { items: [
    { name: '事件研究（A 股日度）', date: '2027-01-20', url: '/resources/method-event-study' },
    { name: '因子检验、风险与波动', name_en: 'Factor evaluation, Risk and volatility', date: '2027-01-12' },
  ] })
  assert.doesNotMatch(JSON.stringify(live.body), /secret|reader@|user_/)
})

test('request input checks and a store without a file', async () => {
  assert.deepEqual(cleanRequest({ text: ' a\tb ', ref: undefined }), { text: 'a b', kind: 'other', ref: '' })
  assert.throws(() => cleanRequest({ text: 5 }), { error: 'request_invalid' })
  const store = requestStore('', { now: () => Date.parse('2027-01-10T00:00:00Z') })
  const { request } = await store.create('user_1', null, { text: 'x', kind: 'data', ref: '' })
  assert.equal((await store.list('user_1')).length, 1)
  assert.deepEqual(await store.list('user_2'), [])
  await store.edit('user_1', request.id, null)
  assert.deepEqual(await store.list('user_1'), [])
})

test('the personal page reads the MCP points of the signed-in reader from the ledger file and never writes it', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'iqf-points-'))
  const { call, signIn, users, forget } = await start(t, { env: { FPR_ACCOUNT_POINTS_DIR: dir } })
  const reader = users.add('reader@example.com'), other = users.add('other@example.com')
  assert.equal((await call('/points')).status, 401)
  await signIn('reader@example.com')
  // Nobody has called a tool: no ledger, the full gift, and still no file afterwards.
  assert.deepEqual((await call('/points')).body, { points: { balance: 1000, granted: 1000, spent: 0, calls: 0 } })
  assert.deepEqual(readdirSync(dir), [])
  // The MCP service charges this reader; the other has no entry yet.
  const ledger = createPoints({ stateDir: dir })
  await ledger.charge(reader.id, 'compare_papers')
  await ledger.charge(reader.id, 'get_paper')
  const before = readFileSync(join(dir, 'points.json'), 'utf8')
  assert.deepEqual((await call('/points')).body, { points: { balance: 996, granted: 1000, spent: 4, calls: 2 } })
  forget()
  await signIn('other@example.com')
  assert.deepEqual((await call('/points')).body.points.balance, 1000)
  assert.equal(readFileSync(join(dir, 'points.json'), 'utf8'), before)
  assert.equal(JSON.parse(before).accounts[other.id], undefined)
  // A ledger that cannot be read is said so, not shown as zero.
  writeFileSync(join(dir, 'points.json'), '{ broken')
  const broken = await call('/points')
  assert.deepEqual([broken.status, broken.body], [503, { error: 'points_unavailable' }])
})

test('points: a different gift, a directory that is not there, nothing configured, and asking the MCP service instead', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'iqf-points-'))
  const gift = await start(t, { env: { FPR_ACCOUNT_POINTS_DIR: dir, FPR_POINTS_GRANT: '200' } })
  gift.users.add('reader@example.com')
  await gift.signIn('reader@example.com')
  assert.deepEqual((await gift.call('/points')).body.points, { balance: 200, granted: 200, spent: 0, calls: 0 })
  const missing = await start(t, { env: { FPR_ACCOUNT_POINTS_DIR: join(dir, 'nope') } })
  missing.users.add('reader@example.com')
  await missing.signIn('reader@example.com')
  assert.equal((await missing.call('/points')).body.error, 'points_unavailable')
  const none = await start(t)
  none.users.add('reader@example.com')
  await none.signIn('reader@example.com')
  assert.deepEqual([(await none.call('/points')).status, (await none.call('/points')).body.error], [503, 'points_unavailable'])
  // Through the MCP service: the session cookie is passed on, and an answer about another account is refused.
  const asked = []
  const answer = { account: 'user_1', points: { balance: 7, granted: 1000, spent: 993, calls: 600 }, costs: {} }
  const read = pointsReader({ pointsUrl: 'http://127.0.0.1:8732/api/v1/account' }, { fetch: async (url, init) => { asked.push([url, init.headers.cookie]); return { ok: true, json: async () => answer } } })
  assert.deepEqual(await read('user_1', 'tok'), { balance: 7, granted: 1000, spent: 993, calls: 600 })
  assert.deepEqual(asked, [['http://127.0.0.1:8732/api/v1/account', COOKIE + '=tok']])
  await assert.rejects(read('user_2', 'tok'))
  await assert.rejects(pointsReader({ pointsUrl: 'http://x' }, { fetch: async () => ({ ok: false, status: 401 }) })('user_1', 'tok'))
  assert.equal(pointsReader({}), null)
})

test('anyone may ask how many accounts there are; the login service is asked once in ten minutes', async t => {
  const { call, users } = await start(t)
  users.add('one@example.com'); users.add('two@example.com')
  const first = await call('/count')
  assert.equal(first.status, 200)
  assert.deepEqual(first.body, { accounts: 2 })
  users.add('three@example.com')
  assert.deepEqual((await call('/count')).body, { accounts: 2 })
})

test('a request, its change and its withdrawal are each told to the Feishu group, with who asked', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'iqf-requests-'))
  const said = []
  const { call, signIn, users } = await start(t, { env: { FPR_ACCOUNT_STATE_DIR: dir }, notify: async text => { said.push(text) } })
  users.add('reader@example.com', { customData: { role: 'finance', affiliation: 'Example Asset Management' } })
  await signIn('reader@example.com')
  const made = (await call('/requests', { text: 'the PDF does not open on a phone', kind: 'issue', ref: 'https://example.com/a' })).body.request
  assert.equal(said[0], '读者意见｜网站问题\nthe PDF does not open on a phone\n参考：https://example.com/a\n来自：reader@example.com｜金融机构从业者｜Example Asset Management')
  await call('/requests', { text: 'the PDF does not open on a phone', kind: 'issue', ref: 'https://example.com/a' })
  assert.equal(said.length, 1)   // the same request sent twice is told once
  await call('/requests/update', { id: made.id, text: 'the PDF does not open on any phone', kind: 'issue' })
  assert.match(said[1], /^读者修改了意见｜网站问题\nthe PDF does not open on any phone\n来自：/)
  await call('/requests/withdraw', { id: made.id })
  assert.match(said[2], /^读者撤回了意见｜网站问题\nthe PDF does not open on any phone\n/)
})

test('with a bot address of its own, a new account goes to that group and a request stays in the other', async t => {
  const requests = [], signups = [], wait = ms => new Promise(done => setTimeout(done, ms))
  const dir = mkdtempSync(join(tmpdir(), 'account-'))
  const { call, users } = await start(t, { env: { FPR_ACCOUNT_ORIGINS: 'https://quant.example.test', FPR_ACCOUNT_STATE_DIR: dir }, signupWait: { unfinished: 300, settle: 10 },
    notify: async text => { requests.push(text) }, notifySignup: async text => { signups.push(text) } })
  await call('/code', { email: 'a@example.com' })
  const ticket = (await call('/verify', { email: 'a@example.com', code: users.mailed.get('a@example.com') })).body.signup
  await call('/signup', { ticket, accept: true }, { origin: 'https://quant.example.test' })
  await call('/settings', { purposes: ['learning'] })
  await call('/requests', { kind: 'idea', text: '加一个导出按钮' })
  await wait(80)
  assert.equal(signups.length, 1)
  assert.match(signups[0], /^新注册｜引导已填完/)
  assert.equal(requests.length, 1)
  assert.match(requests[0], /加一个导出按钮/)
})

test('a new account is told once after the onboarding, with its answers, or after a while as not finished', async t => {
  const said = [], wait = ms => new Promise(done => setTimeout(done, ms))
  const { call, users } = await start(t, { env: { FPR_ACCOUNT_ORIGINS: 'https://quant.example.test' },
    signupWait: { unfinished: 150, settle: 10 }, notify: async text => { said.push(text) } })
  const join = async (email, page) => {
    await call('/code', { email })
    const ticket = (await call('/verify', { email, code: users.mailed.get(email) })).body.signup
    await call('/signup', { ticket, accept: true, ...(page && { page }) }, { origin: 'https://quant.example.test' })
    return ticket
  }
  const ticket = await join('a@example.com', 'zh')
  await call('/signup', { ticket, accept: true }, { origin: 'https://quant.example.test' })   // the same ticket again: one account, one message
  await call('/profile', { role: 'student', affiliation: '湖南大学' })
  await call('/settings', { purposes: ['empirical', 'quant'], purpose_detail: { empirical: { field: ['finance', 'other'], field_other: '金融科技' }, quant: { asset: ['a-share'] } }, purpose_note: '写毕业论文' })
  await wait(60)
  assert.equal(said.length, 1)
  assert.equal(said[0], ['新注册｜引导已填完', '邮箱：a@example.com', '身份：学生', '单位：湖南大学', '注册页面：中文站', '用途：学术研究、业界量化投研',
    '　学术研究：学科方向 金融学、金融科技', '　业界量化投研：资产 A 股', '补充：写毕业论文', '测试站：quant.example.test',
    '注册合计 43 人'].join('\n'))
  await call('/settings', { purposes: ['learning'] })   // changed later on the personal page: not told again
  await wait(30)
  assert.equal(said.length, 1)
  await call('/logout', {})
  await join('b@example.com', 'en')
  await wait(250)
  assert.equal(said.length, 2)
  assert.match(said[1], /^新注册｜引导未填完（注册 30 分钟后还没填完两页）\n邮箱：b@example.com\n身份：未填\n单位：未填\n注册页面：英文站\n测试站：quant.example.test\n注册合计 44 人$/)
  assert.equal(signupNotice({ email: 'c@example.com', finished: false }), '新注册｜引导未填完（注册 30 分钟后还没填完两页）\n邮箱：c@example.com\n身份：未填\n单位：未填')
  // The live site is not named; a test site is.
  assert.ok(!signupNotice({ email: 'c@example.com', finished: false, site: 'quant.hfthnu.com' }).includes('quant.hfthnu.com'))
  assert.match(signupNotice({ email: 'c@example.com', finished: false, site: 'clean.example.test' }), /\n测试站：clean\.example\.test$/)
  assert.match(signupNotice({ email: 'c@example.com', finished: false, accounts: 7, base: 42 }), /\n注册合计 49 人$/)
  // With its own bot address, a new account goes to that group and a reader's request stays in the other.
  assert.deepEqual(accountConfig({ ...ENV, FPR_ACCOUNT_SIGNUP_FEISHU_WEBHOOK: ' https://example.com/signup ' }).signupFeishu, { url: 'https://example.com/signup', secret: '' })
})

test('wishes: each click is told with who and the running count of its place; a reader is counted once', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'iqf-wishes-'))
  const said = [], wait = () => new Promise(done => setTimeout(done, 20))
  const { call, signIn, users, forget } = await start(t, { env: { FPR_ACCOUNT_STATE_DIR: dir }, notify: async text => { said.push(text) } })
  // Not signed in: a vote is taken, voting again replaces the first one.
  assert.deepEqual((await call('/wish', { area: 'agent-vote', items: ['factor-library', 'hosted-backtest'] })).body, { ok: true })
  await call('/wish', { area: 'agent-vote', items: ['factor-library'] })
  await wait()
  assert.match(said[1], /^许愿｜Agent 接入页投票\n来自：未登录访客\n选了：公开因子库\n本区累计：卖方研报复现代码库 0｜公开因子库 1｜清洗好的 A 股行情和财务数据 0｜在服务器上跑回测 0｜/)
  // Another browser is another person.
  await call('/wish', { area: 'agent-vote', items: ['factor-library'] }, { ip: '198.51.100.7' })
  await wait()
  assert.match(said[2], /公开因子库 2｜/)
  // Signed in: who it was; the open-and-data dots, on and off.
  users.add('reader@example.com', { customData: { role: 'student', affiliation: '湖南大学' } })
  await signIn('reader@example.com')
  await call('/wish', { area: 'open-wish', items: ['repro-price'], on: true })
  await call('/wish', { area: 'open-wish', items: ['data-ashare'], on: true })
  await wait()
  assert.equal(said[4], '许愿｜开源与数据页\n来自：reader@example.com｜学生｜湖南大学\n许愿：A 股行情与财务\n本区累计：\n　复现：量价因子 1\n　数据：A 股行情与财务 1')
  await call('/wish', { area: 'open-wish', items: ['repro-price'], on: false })
  await wait()
  assert.equal(said[5], '许愿｜开源与数据页\n来自：reader@example.com｜学生｜湖南大学\n取消许愿：量价因子\n本区累计：\n　数据：A 股行情与财务 1')
  await call('/wish', { area: 'launch', on: true, path: '/agent/' })
  await wait()
  assert.equal(said[6], '许愿｜正式开通后邮件通知我\n来自：reader@example.com｜学生｜湖南大学\n页面：/agent/\n本区累计 1 人')
  // Refused: an unknown item, three picks, the launch button without signing in.
  assert.equal((await call('/wish', { area: 'agent-vote', items: ['made-up'] })).status, 400)
  assert.equal((await call('/wish', { area: 'agent-vote', items: ['factor-library', 'ashare-data', 'other'] })).status, 400)
  assert.equal((await call('/wish', { area: 'open-wish', items: ['repro-price'] })).status, 400)
  forget()
  assert.equal((await call('/wish', { area: 'launch', on: true })).status, 401)
  // The counts outlive the process: a new service reads them back.
  const again = await start(t, { env: { FPR_ACCOUNT_STATE_DIR: dir }, notify: async text => { said.push(text) } })
  await again.call('/wish', { area: 'agent-vote', items: ['other'] }, { ip: '192.0.2.9' })
  await wait()
  assert.match(said.at(-1), /公开因子库 2｜.*其他 1$/)
})

test('wishes: a reader is answered at once when Feishu cannot be reached, and clicking too fast is refused', async t => {
  const { call } = await start(t, { notify: feishuNotifier({ url: 'http://127.0.0.1:9/hook' }) })
  assert.deepEqual((await call('/wish', { area: 'agent-vote', items: ['other'] })).body, { ok: true })
  let last
  for (let i = 0; i < 21; i++) last = await call('/wish', { area: 'agent-vote', items: ['other'] })
  assert.equal(last.status, 429)
})

test('Feishu: nothing is sent without an address; a signed message carries the bot\'s signature; a failure never throws', async () => {
  let posted = null
  const post = async (url, init) => { posted = { url, body: JSON.parse(init.body) }; return { ok: true, status: 200, json: async () => ({ code: 0 }) } }
  assert.equal(await feishuNotifier({ url: '' }, { fetch: post })('hello'), false)
  assert.equal(posted, null)
  assert.equal(await feishuNotifier({ url: 'https://example.com/hook' }, { fetch: post })('hello'), true)
  assert.deepEqual(posted, { url: 'https://example.com/hook', body: { msg_type: 'text', content: { text: 'hello' } } })
  // The signature Feishu documents: HMAC-SHA256 keyed by "<timestamp>\n<secret>" over nothing, in base64.
  const signed = feishuBody('hello', 'demo-secret', 1700000000)
  assert.equal(signed.timestamp, '1700000000')
  assert.equal(signed.sign, createHmac('sha256', '1700000000\ndemo-secret').update('').digest('base64'))
  assert.equal(await feishuNotifier({ url: 'https://example.com/hook' }, { fetch: async () => { throw new Error('down') } })('hello'), false)
  assert.equal(await feishuNotifier({ url: 'https://example.com/hook' }, { fetch: async () => ({ ok: true, status: 200, json: async () => ({ code: 19021 }) }) })('hello'), false)
  assert.equal(requestNotice('new', { kind: 'data', text: 'minute bars' }, { email: null }), '读者意见｜数据\nminute bars')
})

test('a reader is not kept waiting, and their request is kept, when Feishu cannot be reached', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'iqf-requests-'))
  const { call, signIn, users } = await start(t, { env: { FPR_ACCOUNT_STATE_DIR: dir }, notify: feishuNotifier({ url: 'http://127.0.0.1:9/hook' }) })
  users.add('reader@example.com')
  await signIn('reader@example.com')
  const answer = await call('/requests', { text: 'something to build', kind: 'other' })
  assert.equal(answer.status, 200)
  assert.equal((await call('/requests')).body.requests.length, 1)
})

test('the reader summary is for the platform\'s own addresses only, and says each reader\'s answers in words', async t => {
  const { call, signIn, users, forget } = await start(t, { env: { FPR_ACCOUNT_ADMINS: 'Boss@Example.com' } })
  users.add('a@uni.edu', { createdAt: Date.parse('2027-01-09T08:00:00Z'), customData: { role: 'student', affiliation: '某大学', site: { purposes: ['quant'], purpose_detail: { quant: { asset: ['options'] } }, purpose_note: '想看期权' } } })
  users.add('b@corp.com', { createdAt: Date.parse('2027-01-08T08:00:00Z'), customData: {} })
  users.add('boss@example.com')
  // not signed in, and signed in as a reader: refused
  assert.equal((await call('/admin/readers')).status, 401)
  await signIn('a@uni.edu')
  assert.equal((await call('/requests', { kind: 'data', text: '想要期权隐含波动率数据' })).status, 200)
  const reader = await call('/admin/readers')
  assert.equal(reader.status, 403)
  assert.equal(reader.body.error, 'not_admin')
  forget()
  await signIn('boss@example.com')
  const r = await call('/admin/readers')
  assert.equal(r.status, 200)
  assert.equal(r.body.accounts, 3)
  assert.equal(r.body.onboarded, 1)
  const a = r.body.readers.find(x => x.email === 'a@uni.edu')
  assert.equal(a.role, '学生')
  assert.match(a.id, /^user_/, 'the account id, to match the dashboard\'s Umami records')
  assert.equal(a.affiliation, '某大学')
  assert.equal(a.onboarded, true)
  assert.equal(a.note, '想看期权')
  assert.ok(a.purposes.length === 1 && !/^quant$/.test(a.purposes[0]), 'purposes are names, not ids')
  assert.equal(r.body.readers.find(x => x.email === 'b@corp.com').onboarded, false)
  assert.equal(r.body.roles['未填'], 2)
  assert.equal(r.body.requests.length, 1)
  assert.equal(r.body.requests[0].kind, '数据')
  assert.equal(r.body.requests[0].email, 'a@uni.edu')
})

test('the dashboard\'s server reads the reader summary with its key, without anyone signing in', async t => {
  const KEY = 'k'.repeat(40)
  const { call, signIn, users, events } = await start(t, { env: { FPR_ACCOUNT_DASHBOARD_KEY: KEY } })
  users.add('a@uni.edu')
  const r = await call('/admin/readers', null, { headers: { 'x-dashboard-key': KEY } })
  assert.equal(r.status, 200)
  assert.equal(r.body.accounts, 1)
  assert.ok(events.some(e => e.event === 'admin_readers' && e.account === 'dashboard'))
  const wrong = await call('/admin/readers', null, { headers: { 'x-dashboard-key': 'x'.repeat(40) } })
  assert.equal(wrong.status, 403)
  assert.equal(wrong.body.error, 'bad_key')
  // a wrong key is refused even with a platform address signed in: the key, when sent, decides
  await signIn('a@uni.edu')
  assert.equal((await call('/admin/readers', null, { headers: { 'x-dashboard-key': 'nope' } })).status, 403)
  assert.equal((await call('/admin/readers')).status, 403, 'a reader signed in is still refused')
})

test('a dashboard key that is not set, or too short, lets nobody in', async t => {
  for (const env of [{}, { FPR_ACCOUNT_DASHBOARD_KEY: 'short' }]) {
    const { call, users } = await start(t, { env })
    users.add('a@uni.edu')
    for (const key of ['short', '', ' ']) {
      const r = await call('/admin/readers', null, { headers: key ? { 'x-dashboard-key': key } : {} })
      assert.ok(r.status === 401 || r.status === 403, `refused with ${JSON.stringify(key)}`)
    }
  }
  assert.equal(sameKey('', ''), false)
  assert.equal(sameKey('a', ''), false)
  assert.equal(sameKey('abc', 'abc'), true)
})

test('without admin addresses the reader summary says it is not set up', async t => {
  const { call, signIn, users } = await start(t)
  users.add('a@uni.edu')
  await signIn('a@uni.edu')
  const r = await call('/admin/readers')
  assert.equal(r.status, 403)
  assert.equal(r.body.error, 'no_admins')
})

test('a room of readers on one network may all ask for codes: 300 an hour from one address and 150 different addresses a day by default', async t => {
  const { call, events, config } = await start(t)
  assert.deepEqual([config.codesPerAddressHour, config.requestsPerMinute, config.mailsPerDay, config.passwordPerAddress, config.sendConcurrency], [300, 3000, 150, 300, 4])
  for (let i = 0; i < 150; i++) assert.equal((await call('/code', { email: 'r' + i + '@uni.edu' })).status, 200, 'reader ' + i)
  const full = await call('/code', { email: 'late@uni.edu' })
  assert.deepEqual([full.status, full.body.error], [429, 'mail_full'])
  assert.ok(events.some(e => e.event === 'code' && e.outcome === 'limited' && e.reason === 'day_full' && e.domain === 'uni.edu' && !JSON.stringify(e).includes('late@')))
})

test('the address limit and the call limit can be set; each refusal is logged with why', async t => {
  const { call, events, clock } = await start(t, { env: { FPR_ACCOUNT_CODES_PER_ADDRESS_HOUR: '3', FPR_ACCOUNT_REQUESTS_PER_MINUTE: '6', FPR_ACCOUNT_MAILS_PER_DAY: '1000' } })
  for (let i = 0; i < 3; i++) assert.equal((await call('/code', { email: 'n' + i + '@uni.edu' })).status, 200)
  const room = await call('/code', { email: 'n9@uni.edu' })
  assert.deepEqual([room.status, room.body.error], [429, 'too_many'])
  assert.equal((await call('/code', { email: 'n0@uni.edu' }, { ip: '198.51.100.7' })).status, 429)   // the same address within the minute
  for (let i = 0; i < 2; i++) await call('/count', null, { ip: '198.51.100.8' })
  clock.now += 61_000
  for (let i = 0; i < 6; i++) assert.equal((await call('/me', null, { ip: '198.51.100.9' })).status, 200)
  assert.equal((await call('/me', null, { ip: '198.51.100.9' })).status, 429)
  assert.equal((await call('/me', null, { ip: '198.51.100.9' })).status, 429)
  const why = events.filter(e => e.outcome === 'limited' || e.event === 'limited').map(e => e.reason)
  assert.deepEqual(why, ['address_hour', 'email_minute', 'requests_minute'], 'a flood of calls is logged once')
})

test('the day is the mailbox\'s day (from 0:00 UTC), an address mailed twice counts once, and a restart keeps the count', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'iqf-stats-'))
  const clock = { now: Date.parse('2027-01-10T15:00:00Z') }
  const env = { FPR_ACCOUNT_STATE_DIR: dir, FPR_ACCOUNT_MAILS_PER_DAY: '2' }
  const first = await start(t, { env, clock })
  assert.equal((await first.call('/code', { email: 'x@uni.edu' })).status, 200)
  assert.equal((await first.call('/code', { email: 'y@uni.edu' })).status, 200)
  clock.now += 61_000
  assert.equal((await first.call('/code', { email: 'x@uni.edu' })).status, 200, 'a second code to the same address is no new recipient')
  assert.equal((await first.call('/code', { email: 'z@uni.edu' })).body.error, 'mail_full')
  await first.app.flush()
  const saved = readFileSync(join(dir, 'signup-stats.json'), 'utf8')
  assert.ok(!saved.includes('uni.edu'), 'addresses are kept only as hashes')
  const again = await start(t, { env, clock })
  assert.equal((await again.call('/code', { email: 'z@uni.edu' })).body.error, 'mail_full', 'the restart did not start the day again')
  clock.now = Date.parse('2027-01-11T00:00:01Z')   // 8:00 Beijing time
  assert.equal((await again.call('/code', { email: 'z@uni.edu' })).status, 200)
})

test('several different addresses refused in a row is the mail service: the page says so and the group is told once', async t => {
  const said = []
  const { call, users, clock, events } = await start(t, { notify: async text => { said.push(text) } })
  const real = users.sendCode.bind(users)
  users.sendCode = async () => { throw new AccountError(400, 'email_rejected') }
  for (let i = 0; i < 4; i++) assert.equal((await call('/code', { email: 'p' + i + '@uni.edu' })).body.error, 'email_rejected')
  const down = await call('/code', { email: 'p4@uni.edu' })
  assert.deepEqual([down.status, down.body.error], [503, 'mail_down'])
  assert.equal((await call('/code', { email: 'p5@uni.edu' })).body.error, 'mail_down')
  assert.equal(said.filter(s => s.includes('疑似发不出去')).length, 1, 'told once an hour')
  assert.ok(events.some(e => e.outcome === 'rejected' && e.mailer === 'suspect'))
  // a delivery ends the suspicion; refusals spread over more than ten minutes are the readers' addresses
  users.sendCode = real
  assert.equal((await call('/code', { email: 'ok@uni.edu' })).status, 200)
  users.sendCode = async () => { throw new AccountError(400, 'email_rejected') }
  for (let i = 0; i < 6; i++) { clock.now += 3 * 60_000; assert.equal((await call('/code', { email: 'q' + i + '@uni.edu' })).body.error, 'email_rejected') }
  // the mailbox saying it is full: the day's message at once
  users.sendCode = async () => { throw new AccountError(429, 'mail_full', { mailbox: true }) }
  clock.now += 3600_000
  assert.equal((await call('/code', { email: 'w@uni.edu' })).body.error, 'mail_full')
  assert.ok(said.some(s => s.includes('已到发信额度')))
})

test('the group is told when the day is eight tenths used and when it is full, and when many are refused in an hour', async t => {
  const said = []
  const { call } = await start(t, { env: { FPR_ACCOUNT_MAILS_PER_DAY: '5', FPR_ACCOUNT_CODES_PER_ADDRESS_HOUR: '1000' }, notify: async text => { said.push(text) } })
  for (let i = 0; i < 3; i++) await call('/code', { email: 'a' + i + '@uni.edu' })
  assert.equal(said.length, 0)
  await call('/code', { email: 'a3@uni.edu' })
  assert.equal(said.length, 1)
  assert.match(said[0], /4 个邮箱.*上限 5 的八成/)
  await call('/code', { email: 'a4@uni.edu' })
  assert.match(said[1], /已发满 5 个邮箱/)
  for (let i = 0; i < 60; i++) await call('/code', { email: 'b' + i + '@uni.edu' })
  assert.equal(said.filter(s => /被限额挡住/.test(s)).length, 1)
})

test('the dashboard reads the sign-in numbers and this server\'s load with its key', async t => {
  const KEY = 'k'.repeat(40)
  const { call, users } = await start(t, { env: { FPR_ACCOUNT_DASHBOARD_KEY: KEY } })
  await call('/code', { email: 'a@uni.edu' })
  await call('/verify', { email: 'a@uni.edu', code: users.mailed.get('a@uni.edu') })
  await call('/signup', { ticket: (await call('/verify', { email: 'a@uni.edu', code: users.mailed.get('a@uni.edu') })).body.signup, accept: true })
  await call('/code', { email: 'a@uni.edu' })   // refused: within the minute
  assert.equal((await call('/admin/stats', null, { cookie: '' })).status, 401)
  assert.equal((await call('/admin/stats', null, { headers: { 'x-dashboard-key': 'x'.repeat(40) } })).status, 403)
  const r = await call('/admin/stats', null, { headers: { 'x-dashboard-key': KEY } })
  assert.equal(r.status, 200)
  assert.equal(r.body.mail.recipients, 1)
  assert.equal(r.body.mail.limit, 150)
  assert.equal(r.body.mail.hours.length, 48)
  const now = r.body.mail.hours.at(-1)
  assert.deepEqual([now.sent, now.verified, now.signup, now.limited.email_minute], [1, 2, 1, 1])
  assert.equal(r.body.limits.per_address_hour, 300)
  assert.equal(r.body.server.load.length, 3)
  assert.ok(r.body.server.cpus >= 1 && r.body.server.mem_total > r.body.server.mem_free)
  assert.ok(!JSON.stringify(r.body).includes('a@uni.edu'))
})

test('the dashboard\'s server passes on its own alerts: only its kinds, worded here, once an hour', async t => {
  const KEY = 'k'.repeat(40), said = []
  const { call, signIn, users } = await start(t, { env: { FPR_ACCOUNT_DASHBOARD_KEY: KEY, FPR_ACCOUNT_ADMINS: 'boss@uni.edu' }, notify: async text => { said.push(text) } })
  const post = (body, headers = { 'x-dashboard-key': KEY }) => call('/admin/alert', body, { headers })
  const r = await post({ kind: 'gz_connections', value: 1200, limit: 1536 })
  assert.deepEqual([r.status, r.body.sent], [200, true])
  assert.match(said[0], /连接数 1200.*1536 的 78%/)
  assert.equal((await post({ kind: 'gz_connections', value: 1300, limit: 1536 })).body.sent, false)
  for (const body of [{ kind: 'quota_full', value: 1 }, { kind: 'constructor', value: 1 }, { kind: 'gz_unknown', value: 1 }, { kind: 'gz_5xx', value: 'many' }])
    assert.equal((await post(body)).status, 400, JSON.stringify(body))
  assert.equal((await post({ kind: 'gz_5xx', value: 3 }, { 'x-dashboard-key': 'x'.repeat(40) })).status, 403)
  users.add('boss@uni.edu')
  await signIn('boss@uni.edu')
  assert.equal((await post({ kind: 'gz_5xx', value: 3 }, {})).status, 403, 'only the dashboard\'s server, not a signed-in admin')
  assert.equal(said.length, 1)
})

test('codes go out four at a time; one that waits too long is told to try again and is not counted against the reader', async t => {
  const users = fakeUsers()
  const real = users.sendCode.bind(users)
  const held = []
  users.sendCode = email => new Promise(done => held.push(() => done(real(email))))
  const KEY = 'k'.repeat(40)
  const { call, events } = await start(t, { users, sendWait: 80, env: { FPR_ACCOUNT_SEND_CONCURRENCY: '2', FPR_ACCOUNT_DASHBOARD_KEY: KEY } })
  const first = call('/code', { email: 'a@uni.edu' }), second = call('/code', { email: 'b@uni.edu' })
  await new Promise(done => setTimeout(done, 20))
  const queued = await call('/admin/stats', null, { headers: { 'x-dashboard-key': KEY } })
  assert.deepEqual(queued.body.sending, { running: 2, waiting: 0 })
  assert.equal(queued.body.limits.send_concurrency, 2)
  const third = await call('/code', { email: 'c@uni.edu' })
  assert.deepEqual([third.status, third.body.error, third.body.retry_in], [503, 'mail_busy', 30])
  assert.ok(events.some(e => e.event === 'code' && e.outcome === 'limited' && e.reason === 'mail_busy'))
  while (held.length) held.shift()()
  assert.equal((await first).status, 200)
  assert.equal((await second).status, 200)
  // a turn frees up: the reader who waited asks again at once, and that is not "too soon"
  const again = call('/code', { email: 'c@uni.edu' })
  await new Promise(done => setTimeout(done, 20))
  held.shift()()
  assert.equal((await again).status, 200)
})

test('a code the mail service clearly did not send does not count against the reader; one that timed out does', async t => {
  const users = fakeUsers()
  const real = users.sendCode.bind(users)
  const { call } = await start(t, { users })
  users.sendCode = async () => { throw Object.assign(new Error('login service refused to send a code: HTTP 500'), { answered: true }) }
  assert.equal((await call('/code', { email: 'r@uni.edu' })).status, 502)
  users.sendCode = real
  assert.equal((await call('/code', { email: 'r@uni.edu' })).status, 200, 'asked again at once')
  users.sendCode = async () => { throw new Error('The operation was aborted due to timeout') }
  assert.equal((await call('/code', { email: 's@uni.edu' })).status, 502)
  users.sendCode = real
  const soon = await call('/code', { email: 's@uni.edu' })
  assert.deepEqual([soon.status, soon.body.error], [429, 'too_many'], 'it may have gone out: the reader waits the minute')
})

test('the codes of Logto\'s own sign-in page count against the day; when its log cannot be read the last number stays', async t => {
  const users = fakeUsers()
  let logto = 140, since = null
  users.pageCodesSince = async from => { since = from; if (logto === null) throw new Error('HTTP 500'); return logto }
  const KEY = 'k'.repeat(40)
  const { call, app } = await start(t, { users, env: { FPR_ACCOUNT_DASHBOARD_KEY: KEY } })
  assert.equal(await app.readLogtoPage(), 140)
  assert.equal(since, Date.parse('2027-01-10T00:00:00Z'), 'from the start of the UTC day')
  for (let i = 0; i < 10; i++) assert.equal((await call('/code', { email: 'p' + i + '@uni.edu' })).status, 200)
  assert.equal((await call('/code', { email: 'late@uni.edu' })).body.error, 'mail_full')
  let mail = (await call('/admin/stats', null, { headers: { 'x-dashboard-key': KEY } })).body.mail
  assert.deepEqual([mail.recipients, mail.site, mail.logto_page.n, mail.logto_page.ok], [150, 10, 140, true])
  logto = null
  assert.equal(await app.readLogtoPage(), null)
  mail = (await call('/admin/stats', null, { headers: { 'x-dashboard-key': KEY } })).body.mail
  assert.deepEqual([mail.recipients, mail.logto_page.n, mail.logto_page.ok], [150, 140, false])
})

test('Logto\'s log is read for the three ways its page mails a code, newest first, until the day\'s start', async t => {
  const since = Date.parse('2027-01-10T00:00:00Z')
  const seen = []
  const rows = { SignIn: [{ createdAt: since + 5, payload: { result: 'Success' } }, { createdAt: since + 4, payload: { result: 'Error' } }, { createdAt: since - 1, payload: { result: 'Success' } }],
    Register: [{ createdAt: since + 9, payload: { result: 'Success' } }], ForgotPassword: [] }
  const fetchFake = async (url) => {
    const u = new URL(url)
    if (u.pathname === '/oidc/token') return Response.json({ access_token: 't', expires_in: 3600 })
    seen.push(u.searchParams.get('logKey'))
    return Response.json(rows[u.searchParams.get('logKey').split('.')[1]])
  }
  const users = logtoUsers(accountConfig(ENV), { fetch: fetchFake })
  assert.equal(await users.pageCodesSince(since), 2)
  assert.deepEqual(seen, LOGTO_CODE_KEYS)
  assert.ok(LOGTO_CODE_KEYS.includes('Interaction.SignIn.Verification.EmailVerificationCode.Create'))
})

test('group messages go out one at a time; past the backlog the rest become one line', async t => {
  const said = []
  let release
  const send = async text => { said.push(text); if (said.length === 1) await new Promise(done => { release = done }); return true }
  const notify = pacedNotifier(send, { gap: 1, backlog: 3 })
  const results = ['1', '2', '3', '4', '5', '6'].map(text => notify(text))
  await new Promise(done => setTimeout(done, 5))
  assert.deepEqual(said, ['1'], 'one at a time')
  release()
  const answers = await Promise.all(results)
  await new Promise(done => setTimeout(done, 20))
  assert.deepEqual(answers, [true, true, true, true, false, false])
  assert.deepEqual(said.slice(0, 4), ['1', '2', '3', '4'])
  assert.match(said[4], /另有 2 条通知/)
  assert.equal(said.length, 5)
})

test('the send queue lets the next one in when one finishes, and refuses after the wait', async t => {
  const queue = sendQueue(1, 30)
  let open
  const first = queue.run(() => new Promise(done => { open = done }))
  const second = queue.run(async () => 'second')
  const third = queue.run(async () => 'third')
  assert.equal(queue.waiting, 2)
  open('first')
  assert.deepEqual(await Promise.all([first, second, third]), ['first', 'second', 'third'])
  const hold = queue.run(() => new Promise(done => setTimeout(() => done('slow'), 80)))
  await assert.rejects(queue.run(async () => 'late'), e => e.busy === true)
  assert.equal(await hold, 'slow')
  assert.equal(queue.running, 0)
})

test('a throwaway-mailbox list that cannot be read stops no one: codes still go out, and the group is told once', async t => {
  const { isDisposable, disposableListProblem, forgetDisposableList } = await import('../disposable.mjs')
  forgetDisposableList()
  t.after(forgetDisposableList)
  // The file is gone, as in a package built without it.
  assert.equal(disposableListProblem(() => { throw Object.assign(new Error('no such file'), { code: 'ENOENT' }) }), 'ENOENT')
  assert.equal(isDisposable('x@guerrillamailblock.com'), false, 'every address passes')
  const said = []
  const { call, users } = await start(t, { alertNotify: async text => { said.push(text) } })
  assert.equal((await call('/code', { email: 'x@guerrillamailblock.com' })).status, 200)
  assert.equal((await call('/code', { email: 'reader@hnu.edu.cn' }, { ip: '198.51.100.7' })).status, 200)
  assert.equal(users.mailed.has('reader@hnu.edu.cn'), true)
  assert.equal(said.length, 1)
  assert.match(said[0], /临时邮箱名单读不到/)
  // Back in use once it can be read again (a restart on a good package).
  forgetDisposableList()
  assert.equal(disposableListProblem(), null)
  assert.equal(isDisposable('x@guerrillamailblock.com'), true)
})

test('requests failing inside the service are told to the group: five in five minutes, not one', async t => {
  const said = []
  const users = fakeUsers()
  users.checkCode = async () => { throw new Error('boom') }
  const { call } = await start(t, { users, alertNotify: async text => { said.push(text) } })
  const inner = () => said.filter(s => /内部出错/.test(s))
  for (let i = 0; i < 4; i++) assert.equal((await call('/verify', { email: `r${i}@example.com`, code: '123456' }, { ip: '198.51.100.' + (i + 1) })).status, 502)
  assert.equal(inner().length, 0)
  await call('/verify', { email: 'r9@example.com', code: '123456' }, { ip: '198.51.100.9' })
  assert.equal(inner().length, 1)
  assert.match(inner()[0], /近 5 分钟有 5 次/)
  // Once an hour at most, however many more fail.
  await call('/verify', { email: 'r8@example.com', code: '123456' }, { ip: '198.51.100.8' })
  assert.equal(inner().length, 1)
})

test('the list of ended sessions names suspended accounts by a hash of their id, and nobody else', async t => {
  const { accountMark } = await import('../auth.mjs')
  const { call, users, clock } = await start(t)
  users.add('reader@example.com')
  const gone = users.add('gone@example.com', { isSuspended: true })
  const list = await call('/ended')
  assert.equal(list.status, 200)
  assert.deepEqual(list.body.accounts, [accountMark(gone.id)])
  assert.doesNotMatch(JSON.stringify(list.body), /user_|example\.com/)
  assert.match(list.headers.get('cache-control'), /max-age=60/)
  const later = users.add('later@example.com', { isSuspended: true })
  assert.equal((await call('/ended')).body.accounts.length, 1, 'the login service is asked at most once a minute')
  clock.now += 61_000
  assert.deepEqual((await call('/ended')).body.accounts, [accountMark(gone.id), accountMark(later.id)].sort())
})
