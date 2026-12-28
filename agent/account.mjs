// Sign-in for the website itself: a reader types an e-mail address and a code into a form on
// the page they are reading, and is signed in to the same account their AI tools use.
//
// The login service (Logto) signs AI clients in on a page of its own. A form inside the site's
// pages cannot use that page, so this small service stands between the two:
//
//   POST /account/api/code      { email }                 the login service mails a code
//   POST /account/api/verify    { email, code }           the login service checks it; a known
//                                                         account is signed in, a new address
//                                                         gets a ticket to finish signing up
//   POST /account/api/signup    { ticket, role, affiliation, accept }   makes the account
//   POST /account/api/password-login  { email, password }   for readers who set a password; the
//                                                         same answer for a wrong password, an unknown
//                                                         address and an account with no password
//   GET  /account/api/password                            { set }: whether the signed-in reader has one
//   POST /account/api/password  { code, password }        sets or changes it; the code is one mailed by
//                                                         POST /code to the reader's own address
//   GET  /account/api/me                                  who the cookie says is signed in
//   POST /account/api/profile   { name, role, affiliation }
//   POST /account/api/logout
//   GET  /account/api/settings                            what the reader chose on their personal page
//   POST /account/api/settings  { topics, follows, reading, feeds, skills, language }   any of them
//   GET  /account/api/keys                                the public key that checks a session
//
// Codes are made, mailed, checked and expired by the login service; accounts live only there.
// What this service adds is the session: a signed token in an HttpOnly cookie. Other services
// (the MCP endpoint, later the file gate) check it with the public key and never ask here.
//
// Like register.mjs it holds the login service's management secret, so it runs on the login
// service's server, apart from the MCP endpoint.
//
// Settings (environment, read from the service's EnvironmentFile):
//   FPR_AUTH_ISSUER             https://auth.hfthnu.com/oidc                         required
//   FPR_LOGTO_ENDPOINT          where to reach the login service; default: the issuer without /oidc
//   FPR_LOGTO_M2M_ID, _SECRET   the machine-to-machine app (the one register.mjs uses)   required to sign anyone in
//   FPR_LOGTO_M2M_RESOURCE      default https://default.logto.app/api
//   FPR_ACCOUNT_URL             the public address of this service, e.g. https://quant.hfthnu.com/account   required
//   FPR_ACCOUNT_STATE_DIR       where the session key is kept                            required
//   FPR_ACCOUNT_ORIGINS         other origins whose pages may call (comma-separated); pages on
//                               FPR_ACCOUNT_URL's own origin always may
//   FPR_ACCOUNT_COOKIE_DOMAIN   e.g. hfthnu.com, when the site and this service are on different hosts
//   FPR_ACCOUNT_SESSION_DAYS    how long a sign-in lasts; default 30
//   FPR_ACCOUNT_MAILS_PER_DAY   codes mailed in a day, in all; default 300 (the mailbox has a limit of its own)
//
// Passwords are optional (12-28): sign-up stays code-only, a reader may add one on the personal page.
// Logto's own password check has no rate limit of its own, so this service counts tries.
import http from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { SignJWT, jwtVerify, generateKeyPair, exportJWK, importJWK, calculateJwkThumbprint } from 'jose'
import { isEntry } from './entry.mjs'
import { skills as SKILLS } from './reader-skills.mjs'

const MAX_BODY = 8 * 1024
const MAX_SETTINGS = 64 * 1024   // the reading list may hold 200 pages with their titles
export const COOKIE = 'iqf_session'
export const SESSION_AUDIENCE = 'iqf-site'
const SIGNUP_AUDIENCE = 'iqf-signup'
export const ROLES = ['student', 'faculty', 'industry', 'other']   // the same four the login service's own profile page offers
export const PASSWORD_MIN = 8, PASSWORD_MAX = 128
const EMAIL = /^[^\s@"(),:;<>[\\\]]{1,64}@[^\s@"(),:;<>[\\\]]{1,180}\.[^\s@"(),.:;<>[\\\]]{2,}$/

const list = value => String(value || '').split(',').map(s => s.trim()).filter(Boolean)

export function accountConfig(env = process.env) {
  const issuer = String(env.FPR_AUTH_ISSUER || '').replace(/\/$/, '')
  if (!issuer) throw new Error('FPR_AUTH_ISSUER is required (e.g. https://auth.hfthnu.com/oidc)')
  const url = String(env.FPR_ACCOUNT_URL || '').replace(/\/$/, '')
  if (!url) throw new Error('FPR_ACCOUNT_URL is required: the public address of this service (e.g. https://quant.hfthnu.com/account)')
  const number = (name, fallback) => {
    const n = env[name] === undefined || env[name] === '' ? fallback : Number(env[name])
    if (!Number.isInteger(n) || n < 1) throw new Error(name + ' must be a whole number above zero')
    return n
  }
  return {
    issuer, url,
    endpoint: String(env.FPR_LOGTO_ENDPOINT || issuer.replace(/\/oidc$/, '')).replace(/\/$/, ''),
    management: env.FPR_LOGTO_M2M_ID && env.FPR_LOGTO_M2M_SECRET
      ? { id: env.FPR_LOGTO_M2M_ID, secret: env.FPR_LOGTO_M2M_SECRET, resource: env.FPR_LOGTO_M2M_RESOURCE || 'https://default.logto.app/api' } : null,
    stateDir: env.FPR_ACCOUNT_STATE_DIR || '',
    origins: new Set([new URL(url).origin, ...list(env.FPR_ACCOUNT_ORIGINS)]),
    cookieDomain: env.FPR_ACCOUNT_COOKIE_DOMAIN || '',
    sessionDays: number('FPR_ACCOUNT_SESSION_DAYS', 30),
    mailsPerDay: number('FPR_ACCOUNT_MAILS_PER_DAY', 300),
  }
}

/** What the page is told when a request is refused: a short code it turns into words, and how long to wait. */
export class AccountError extends Error {
  constructor(status, error, extra = {}) { super(error); this.status = status; this.error = error; this.extra = extra }
}

/** An address as it is kept: trimmed and in lower case. Throws when it is not an address. */
export function cleanEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!email || email.length > 128 || !EMAIL.test(email)) throw new AccountError(400, 'email_invalid')
  return email
}

/** The profile fields a reader may set, checked. Missing ones are left out. */
export function cleanProfile(body, { required = false } = {}) {
  const out = {}
  if (body.role !== undefined || required) {
    if (!ROLES.includes(body.role)) throw new AccountError(400, 'profile_invalid', { field: 'role' })
    out.role = body.role
  }
  if (body.affiliation !== undefined || required) {
    const text = typeof body.affiliation === 'string' ? body.affiliation.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim() : ''
    if (!text || text.length > 100) throw new AccountError(400, 'profile_invalid', { field: 'affiliation' })
    out.affiliation = text
  }
  if (body.name !== undefined) {
    const text = typeof body.name === 'string' ? body.name.replace(/[\p{Cc}\p{Cf}<>]/gu, ' ').replace(/\s+/g, ' ').trim() : ''
    if (!text || text.length > 60) throw new AccountError(400, 'profile_invalid', { field: 'name' })
    out.name = text
  }
  return out
}

// What the personal page (/account/) may keep, under customData.site. Each field is checked and
// replaced whole; fields the page does not send are left as they were.
const SITE_LIMITS = { topics: 9, follows: 100, reading: 200, feeds: 30, skills: 30 }
const PICK = /^(?:d:[a-z0-9][a-z0-9-]{0,40}(?:\|t:[a-z0-9][a-z0-9-]{0,40})?|t:[a-z0-9][a-z0-9-]{0,40})$/   // a row, a column or a cell of the topic table
const ID = /^[A-Za-z0-9._:-]{1,80}$/
const plain = (value, limit) => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, limit) : ''
const bad = field => new AccountError(400, 'settings_invalid', { field })
function ids(value, limit, field, shape = ID) {
  if (!Array.isArray(value) || value.length > limit || !value.every(v => typeof v === 'string' && shape.test(v))) throw bad(field)
  return [...new Set(value)]
}
const SKILL_IDS = new Set(SKILLS.map(s => s.id))
const SITE_FIELDS = {
  topics: v => ids(v, SITE_LIMITS.topics, 'topics', PICK),
  follows(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad('follows')
    return { journals: ids(v.journals ?? [], SITE_LIMITS.follows, 'follows'), events: ids(v.events ?? [], SITE_LIMITS.follows, 'follows') }
  },
  reading(v) {
    if (!Array.isArray(v)) throw bad('reading')
    return v.slice(0, SITE_LIMITS.reading).map(item => {
      const href = plain(item?.href, 300)
      if (!href.startsWith('/') || href.startsWith('//')) throw bad('reading')   // pages on this site only
      return { href, title: plain(item.title, 300) || href, ...(Number.isFinite(item.at) && { at: Math.trunc(item.at) }) }
    })
  },
  feeds: v => ids(v, SITE_LIMITS.feeds, 'feeds'),
  skills(v) {   // the same list the site and the MCP prompts use (reader-skills.mjs)
    const picked = ids(v, SITE_LIMITS.skills, 'skills')
    if (!picked.every(id => SKILL_IDS.has(id))) throw bad('skills')
    return picked
  },
  language(v) { if (v !== 'zh' && v !== 'en') throw bad('language'); return v },
}

/** The settings a page sent, checked; unknown fields are refused so a typo is not silently dropped. */
export function cleanSettings(body) {
  const out = {}
  for (const [name, value] of Object.entries(body)) {
    if (!SITE_FIELDS[name]) throw bad(name)
    out[name] = SITE_FIELDS[name](value)
  }
  return out
}
const siteOf = user => (user?.customData?.site && typeof user.customData.site === 'object' && !Array.isArray(user.customData.site)) ? user.customData.site : {}

/** What the page gets to know about an account. */
const viewOf = user => ({
  id: user.id, email: user.primaryEmail || null, name: user.name || null,
  role: ROLES.includes(user.customData?.role) ? user.customData.role : null,
  affiliation: typeof user.customData?.affiliation === 'string' ? user.customData.affiliation : null,
})

/**
 * The one place that knows the login service is Logto: codes and accounts through its
 * management API. Replacing the login service means replacing this function.
 */
export function logtoUsers(config, { fetch: get = fetch, now = () => Date.now() } = {}) {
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
    const response = await get(config.endpoint + '/api' + path, { method, signal: AbortSignal.timeout(15_000),
      headers: { authorization: 'Bearer ' + await managementToken(), ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) })
    if (response.status === 401) token = null
    return response
  }
  const failed = async (what, response) => new Error('login service ' + what + ': HTTP ' + response.status + ' ' + (await response.text().catch(() => '')).slice(0, 300))

  const users = {
    /** Mails a code to the address. 'limited' when the login service says it has sent too many. */
    async sendCode(email) {
      const response = await api('/verification-codes', { method: 'POST', body: { email } })
      if (response.status === 429) return 'limited'
      if (!response.ok) throw await failed('refused to send a code', response)
      return 'sent'
    },
    /** 'ok', 'expired' or 'wrong'. */
    async checkCode(email, code) {
      const response = await api('/verification-codes/verify', { method: 'POST', body: { email, verificationCode: code } })
      if (response.ok) return 'ok'
      if (response.status !== 400) throw await failed('could not check a code', response)
      const reason = await response.json().then(b => String(b?.code || ''), () => '')
      return /expired/.test(reason) ? 'expired' : 'wrong'
    },
    /** 'ok' or 'wrong'. An account without a password answers 'wrong' too. */
    async checkPassword(id, password) {
      const response = await api('/users/' + encodeURIComponent(id) + '/password/verify', { method: 'POST', body: { password } })
      if (response.ok) return 'ok'
      if ([400, 404, 422].includes(response.status)) return 'wrong'
      throw await failed('could not check a password', response)
    },
    async hasPassword(id) {
      const response = await api('/users/' + encodeURIComponent(id) + '/has-password')
      if (response.status === 404) return false
      if (!response.ok) throw await failed('has-password', response)
      return Boolean((await response.json())?.hasPassword)
    },
    /** 'ok', or 'weak' when the login service's password policy refuses it. Setting a password through the management API skips the policy, so this comes first. */
    async passwordPolicy(id, password) {
      const check = await api('/sign-in-exp/default/check-password', { method: 'POST', body: { password, userId: id } })
      if (check.status === 400 || check.status === 422) return 'weak'
      if (!check.ok) throw await failed('could not check the password policy', check)
      return (await check.json().catch(() => ({})))?.result === false ? 'weak' : 'ok'
    },
    /** 'ok', or 'weak' if the login service refuses it after all. */
    async setPassword(id, password) {
      const response = await api('/users/' + encodeURIComponent(id) + '/password', { method: 'PATCH', body: { password } })
      if (response.status === 400 || response.status === 422) return 'weak'
      if (!response.ok) throw await failed('refused the password', response)
      return 'ok'
    },
    async findByEmail(email) {
      const response = await api('/users?' + new URLSearchParams({ 'search.primaryEmail': email, 'mode.primaryEmail': 'exact', page_size: '5' }))
      if (!response.ok) throw await failed('user search', response)
      const found = await response.json()
      return (Array.isArray(found) ? found : []).find(u => String(u.primaryEmail || '').toLowerCase() === email) || null
    },
    async get(id) {
      const response = await api('/users/' + encodeURIComponent(id))
      if (response.status === 404) return null
      if (!response.ok) throw await failed('user', response)
      return response.json()
    },
    /** A new account for a verified address. Someone signing up twice at once gets the account that exists. */
    async create({ email, role, affiliation, acceptedAt }) {
      const response = await api('/users', { method: 'POST', body: { primaryEmail: email, customData: { role, affiliation, terms_accepted_at: acceptedAt, signed_up_on: 'site' } } })
      if (response.status === 422) { const existing = await users.findByEmail(email); if (existing) return existing }
      if (!response.ok) throw await failed('refused the new account', response)
      return response.json()
    },
    async update(id, { name, role, affiliation }) {
      if (name !== undefined) {
        const response = await api('/users/' + encodeURIComponent(id), { method: 'PATCH', body: { name } })
        if (!response.ok) throw await failed('refused the name', response)
      }
      if (role !== undefined || affiliation !== undefined) {
        const response = await api('/users/' + encodeURIComponent(id) + '/custom-data', { method: 'PATCH',
          body: { customData: { ...(role !== undefined && { role }), ...(affiliation !== undefined && { affiliation }) } } })
        if (!response.ok) throw await failed('refused the profile', response)
      }
      return users.get(id)
    },
    /** The personal page's settings, replaced as a whole (Logto merges customData one level deep). */
    async setSite(id, site) {
      const response = await api('/users/' + encodeURIComponent(id) + '/custom-data', { method: 'PATCH', body: { customData: { site } } })
      if (response.status === 404) return null
      if (!response.ok) throw await failed('refused the settings', response)
      return users.get(id)
    },
  }
  return users
}

/** The key that signs sessions: made on first start, kept in the state directory, readable by this service only. */
export async function sessionKey(stateDir) {
  const file = stateDir && join(stateDir, 'session-key.json')
  let jwk = file ? await readFile(file, 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return null; throw error }) : null
  if (!jwk) {
    const pair = await generateKeyPair('ES256', { extractable: true })
    jwk = await exportJWK(pair.privateKey)
    if (file) { await mkdir(stateDir, { recursive: true, mode: 0o700 }); await writeFile(file, JSON.stringify(jwk) + '\n', { mode: 0o600, flag: 'wx' }) }
  }
  const { d, ...publicJwk } = jwk
  const kid = await calculateJwkThumbprint(publicJwk)
  return { privateKey: await importJWK(jwk, 'ES256'), publicKey: await importJWK(publicJwk, 'ES256'), kid, jwks: { keys: [{ ...publicJwk, kid, alg: 'ES256', use: 'sig' }] } }
}

/** The request handler. `users` is logtoUsers() or a stand-in with the same functions; `key` is sessionKey(). */
export function createAccountApp(config, { key, users = config.management ? logtoUsers(config) : null, now = () => Date.now(), log = line => console.log(JSON.stringify(line)) } = {}) {
  const secure = config.url.startsWith('https://')
  const base = new URL(config.url).pathname.replace(/\/$/, '') + '/api'
  const seconds = () => Math.floor(now() / 1000)

  const signed = (claims, audience, lifetime) => new SignJWT(claims).setProtectedHeader({ alg: 'ES256', kid: key.kid })
    .setIssuer(config.url).setAudience(audience).setIssuedAt(seconds()).setExpirationTime(seconds() + lifetime).sign(key.privateKey)
  const checked = (token, audience) => jwtVerify(token, key.publicKey, { issuer: config.url, audience, currentDate: new Date(now()) }).then(r => r.payload, () => null)

  function cookie(value, maxAge) {
    return COOKIE + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (secure ? '; Secure' : '') + (config.cookieDomain ? '; Domain=' + config.cookieDomain : '')
  }
  const sessionCookie = async user => cookie(await signed({ sub: user.id, email: user.primaryEmail || undefined }, SESSION_AUDIENCE, config.sessionDays * 86400), config.sessionDays * 86400)
  const cookieOf = req => { for (const part of String(req.headers.cookie || '').split(';')) { const [name, ...rest] = part.trim().split('='); if (name === COOKIE) return rest.join('=') } return '' }

  // Counters, memory only: emptied when their window ends, and by a restart.
  function counter(length) {
    let start = now(), seen = new Map()
    return (who, add = 1) => {
      if (now() - start >= length) { start = now(); seen = new Map() }
      const n = (seen.get(who) || 0) + add
      if (add) seen.set(who, n)
      return { n, wait: Math.ceil((start + length - now()) / 1000) }
    }
  }
  const perMinute = counter(60_000), codesPerAddress = counter(3600_000), codesPerEmail = counter(3600_000), mailsToday = counter(86400_000), tries = counter(900_000)
  const passwordTries = counter(900_000), passwordCallers = counter(900_000)
  const lastCode = new Map()   // email -> when a code was last mailed
  const callerOf = req => String(req.headers['x-real-ip'] || req.socket.remoteAddress || 'unknown').slice(0, 64)
  const tooMany = wait => new AccountError(429, 'too_many', { retry_in: wait })

  // The profile behind a session, kept a minute so a page that asks often does not ask the login service each time.
  const profiles = new Map()
  async function profileOf(id, fresh = false) {
    const hit = profiles.get(id)
    if (!fresh && hit && hit.until > now()) return hit.user
    const user = await users.get(id)
    if (profiles.size > 5000) profiles.clear()
    profiles.set(id, { user, until: now() + 60_000 })
    return user
  }

  function send(req, res, status, body, headers = {}) {
    const origin = req.headers.origin
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      ...(origin && config.origins.has(origin) && { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' }), ...headers })
    res.end(JSON.stringify(body))
  }
  async function readJson(req, limit = MAX_BODY) {
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) throw new AccountError(400, 'bad_request')
    const chunks = []
    let size = 0
    for await (const chunk of req) { size += chunk.length; if (size > limit) throw new AccountError(413, 'bad_request'); chunks.push(chunk) }
    let body
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new AccountError(400, 'bad_request') }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AccountError(400, 'bad_request')
    return body
  }
  const event = (req, name, fields = {}) => log({ ts: new Date(now()).toISOString(), event: name, ...fields, ip: callerOf(req), ua: String(req.headers['user-agent'] || '').slice(0, 120) })
  const need = () => { if (!users) throw new AccountError(503, 'unavailable') }

  const routes = {
    async 'POST /code'(req, res) {
      need()
      const email = cleanEmail((await readJson(req)).email)
      const caller = callerOf(req)
      // One code a minute for an address, five an hour; twenty an hour from one network; a ceiling for the day.
      const since = now() - (lastCode.get(email) || 0)
      if (since < 60_000) throw tooMany(Math.ceil((60_000 - since) / 1000))
      const forEmail = codesPerEmail(email, 0), fromCaller = codesPerAddress(caller, 0), today = mailsToday('all', 0)
      if (forEmail.n >= 5) throw tooMany(forEmail.wait)
      if (fromCaller.n >= 20) throw tooMany(fromCaller.wait)
      if (today.n >= config.mailsPerDay) throw new AccountError(503, 'unavailable')
      codesPerEmail(email); codesPerAddress(caller); mailsToday('all')
      if (lastCode.size > 20000) lastCode.clear()
      lastCode.set(email, now())
      const outcome = await users.sendCode(email)
      event(req, 'code', { domain: email.split('@')[1], outcome })
      if (outcome === 'limited') throw tooMany(60)
      // The same answer whether or not the address has an account.
      send(req, res, 200, { ok: true, resend_in: 60 })
    },
    async 'POST /verify'(req, res) {
      need()
      const body = await readJson(req)
      const email = cleanEmail(body.email)
      const code = typeof body.code === 'string' ? body.code.trim() : ''
      if (!/^\d{4,8}$/.test(code)) throw new AccountError(400, 'code_wrong')
      const attempt = tries(email)
      if (attempt.n > 8) throw tooMany(attempt.wait)
      const outcome = await users.checkCode(email, code)
      if (outcome !== 'ok') { event(req, 'verify', { ok: false, outcome }); throw new AccountError(400, outcome === 'expired' ? 'code_expired' : 'code_wrong') }
      const user = await users.findByEmail(email)
      if (!user) {
        event(req, 'verify', { ok: true, new: true })
        return send(req, res, 200, { signup: await signed({ sub: email }, SIGNUP_AUDIENCE, 900), email })
      }
      if (user.isSuspended) throw new AccountError(403, 'suspended')
      profiles.set(user.id, { user, until: now() + 60_000 })
      event(req, 'signin', { account: user.id })
      send(req, res, 200, { user: viewOf(user) }, { 'Set-Cookie': await sessionCookie(user) })
    },
    async 'POST /signup'(req, res) {
      need()
      const body = await readJson(req)
      const ticket = typeof body.ticket === 'string' ? await checked(body.ticket, SIGNUP_AUDIENCE) : null
      if (!ticket?.sub) throw new AccountError(400, 'ticket_invalid')
      if (body.accept !== true) throw new AccountError(400, 'terms_required')
      const profile = cleanProfile(body, { required: true })
      const user = await users.create({ email: ticket.sub, role: profile.role, affiliation: profile.affiliation, acceptedAt: new Date(now()).toISOString() })
      if (user.isSuspended) throw new AccountError(403, 'suspended')
      profiles.set(user.id, { user, until: now() + 60_000 })
      event(req, 'signup', { account: user.id })
      send(req, res, 200, { user: viewOf(user), new: true }, { 'Set-Cookie': await sessionCookie(user) })
    },
    async 'POST /password-login'(req, res) {
      need()
      const body = await readJson(req)
      const email = cleanEmail(body.email)
      const password = typeof body.password === 'string' ? body.password : ''
      // Eight tries an address and thirty a network in fifteen minutes; then wait, or sign in with a code.
      const forEmail = passwordTries(email), fromCaller = passwordCallers(callerOf(req))
      if (forEmail.n > 8) throw tooMany(forEmail.wait)
      if (fromCaller.n > 30) throw tooMany(fromCaller.wait)
      if (!password || password.length > PASSWORD_MAX) throw new AccountError(400, 'password_wrong')
      const user = await users.findByEmail(email)
      const outcome = user ? await users.checkPassword(user.id, password) : 'wrong'
      if (outcome !== 'ok') { event(req, 'password_login', { ok: false }); throw new AccountError(400, 'password_wrong') }
      if (user.isSuspended) throw new AccountError(403, 'suspended')
      profiles.set(user.id, { user, until: now() + 60_000 })
      event(req, 'signin', { account: user.id, by: 'password' })
      send(req, res, 200, { user: viewOf(user) }, { 'Set-Cookie': await sessionCookie(user) })
    },
    async 'GET /password'(req, res) {
      need()
      const claims = await checked(cookieOf(req), SESSION_AUDIENCE)
      if (!claims?.sub) throw new AccountError(401, 'signed_out')
      send(req, res, 200, { set: await users.hasPassword(claims.sub) })
    },
    async 'POST /password'(req, res) {
      need()
      const claims = await checked(cookieOf(req), SESSION_AUDIENCE)
      if (!claims?.sub) throw new AccountError(401, 'signed_out')
      const body = await readJson(req)
      const password = typeof body.password === 'string' ? body.password : ''
      if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) throw new AccountError(400, 'password_weak')
      const code = typeof body.code === 'string' ? body.code.trim() : ''
      if (!/^\d{4,8}$/.test(code)) throw new AccountError(400, 'code_wrong')
      const user = await profileOf(claims.sub, true)
      if (!user || user.isSuspended || !user.primaryEmail) throw new AccountError(401, 'signed_out')
      // A stolen cookie alone cannot set a password: the code goes to the account's own mailbox.
      const email = String(user.primaryEmail).toLowerCase()
      // The policy before the code: a refused password must not use up the code.
      if (await users.passwordPolicy(user.id, password) !== 'ok') throw new AccountError(400, 'password_weak')
      const attempt = tries(email)
      if (attempt.n > 8) throw tooMany(attempt.wait)
      const checkedCode = await users.checkCode(email, code)
      if (checkedCode !== 'ok') throw new AccountError(400, checkedCode === 'expired' ? 'code_expired' : 'code_wrong')
      if (await users.setPassword(user.id, password) !== 'ok') throw new AccountError(400, 'password_weak')
      event(req, 'password_set', { account: user.id })
      send(req, res, 200, { ok: true, set: true })
    },
    async 'GET /me'(req, res) {
      const token = cookieOf(req)
      const claims = token && key ? await checked(token, SESSION_AUDIENCE) : null
      if (!claims?.sub) return send(req, res, 200, { user: null }, token ? { 'Set-Cookie': cookie('', 0) } : {})
      if (!users) return send(req, res, 200, { user: { id: claims.sub, email: claims.email || null, name: null, role: null, affiliation: null } })
      const user = await profileOf(claims.sub)
      // Deleted or suspended in the login service: the session ends here.
      if (!user || user.isSuspended) return send(req, res, 200, { user: null }, { 'Set-Cookie': cookie('', 0) })
      // A session used after its first day is extended, so someone who keeps reading stays signed in.
      const renew = seconds() - claims.iat > 86400
      send(req, res, 200, { user: viewOf(user) }, renew ? { 'Set-Cookie': await sessionCookie(user) } : {})
    },
    async 'POST /profile'(req, res) {
      need()
      const claims = await checked(cookieOf(req), SESSION_AUDIENCE)
      if (!claims?.sub) throw new AccountError(401, 'signed_out')
      const profile = cleanProfile(await readJson(req))
      if (!Object.keys(profile).length) throw new AccountError(400, 'profile_invalid')
      const user = await users.update(claims.sub, profile)
      if (!user) throw new AccountError(401, 'signed_out')
      profiles.set(user.id, { user, until: now() + 60_000 })
      event(req, 'profile', { account: user.id, fields: Object.keys(profile) })
      send(req, res, 200, { user: viewOf(user) })
    },
    async 'GET /settings'(req, res) {
      need()
      const claims = await checked(cookieOf(req), SESSION_AUDIENCE)
      if (!claims?.sub) throw new AccountError(401, 'signed_out')
      const user = await profileOf(claims.sub)
      if (!user || user.isSuspended) throw new AccountError(401, 'signed_out')
      send(req, res, 200, { settings: siteOf(user) })
    },
    async 'POST /settings'(req, res) {
      need()
      const claims = await checked(cookieOf(req), SESSION_AUDIENCE)
      if (!claims?.sub) throw new AccountError(401, 'signed_out')
      const changes = cleanSettings(await readJson(req, MAX_SETTINGS))
      if (!Object.keys(changes).length) throw new AccountError(400, 'settings_invalid')
      const current = await profileOf(claims.sub, true)
      if (!current || current.isSuspended) throw new AccountError(401, 'signed_out')
      const user = await users.setSite(claims.sub, { ...siteOf(current), ...changes })
      if (!user) throw new AccountError(401, 'signed_out')
      profiles.set(user.id, { user, until: now() + 60_000 })
      event(req, 'settings', { account: user.id, fields: Object.keys(changes) })
      send(req, res, 200, { settings: siteOf(user) })
    },
    async 'POST /logout'(req, res) {
      const claims = await checked(cookieOf(req), SESSION_AUDIENCE)
      if (claims?.sub) event(req, 'logout', { account: claims.sub })
      send(req, res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) })
    },
    async 'GET /keys'(req, res) { send(req, res, 200, key.jwks, { 'Cache-Control': 'public, max-age=3600' }) },
  }

  return async function handle(req, res) {
    try {
      const { pathname } = new URL(req.url, 'http://local')
      if (pathname === '/healthz') return send(req, res, 200, { ok: true, sign_in: Boolean(users), issuer: config.url })
      if (!pathname.startsWith(base + '/')) throw new AccountError(404, 'not_found')
      const origin = req.headers.origin
      if (req.method === 'OPTIONS') {
        if (!origin || !config.origins.has(origin)) throw new AccountError(403, 'origin_refused')
        res.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' })
        return res.end()
      }
      // A page on another site may not act for the reader: a browser always names the page's origin on a POST.
      if (req.method === 'POST' && origin && !config.origins.has(origin)) throw new AccountError(403, 'origin_refused')
      const busy = perMinute(callerOf(req))
      if (busy.n > 60) throw tooMany(busy.wait)
      const route = routes[req.method + ' ' + pathname.slice(base.length)]
      if (!route) throw new AccountError(404, 'not_found')
      await route(req, res)
    } catch (error) {
      if (res.headersSent) return res.end()
      if (error instanceof AccountError) return send(req, res, error.status, { error: error.error, ...error.extra }, error.extra.retry_in ? { 'Retry-After': String(error.extra.retry_in) } : {})
      // What went wrong inside (the login service's answer may quote settings) stays in the log.
      console.error('account request failed: ' + (error?.stack || error))
      send(req, res, 502, { error: 'unavailable' })
    }
  }
}

/** `node account.mjs --port 8734`: listens until the process is told to stop. */
export async function listen({ port = '8734', host = '127.0.0.1' } = {}, env = process.env) {
  const config = accountConfig(env)
  if (!config.stateDir) throw new Error('FPR_ACCOUNT_STATE_DIR is required (the key that signs sessions is kept there)')
  config.stateDir = resolve(config.stateDir)
  const server = http.createServer(createAccountApp(config, { key: await sessionKey(config.stateDir) }))
  server.requestTimeout = 30_000
  server.headersTimeout = 15_000
  await new Promise((ok, fail) => server.once('error', fail).listen(Number(port), host, ok))
  console.error('site sign-in: http://' + host + ':' + server.address().port + '  (public address ' + config.url + ', sign-in ' + (config.management ? 'on' : 'off: no management app set') + ')')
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
