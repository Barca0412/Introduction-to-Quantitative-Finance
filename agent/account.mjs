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
//   POST /account/api/signup    { ticket, accept, role?, affiliation? }   makes the account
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
//   POST /account/api/settings  { topics, follows, reading, feeds, skills, language,
//                                 purposes, purpose_detail, purpose_note, overview, setup_nudge }   any of them
//   GET  /account/api/requests                            what the signed-in reader asked us to build, newest first
//   POST /account/api/requests  { text, kind, ref }       a new request
//   POST /account/api/wish  { area, items, on?, path? }   public: a click on a wish button, told to the feedback
//                                                         group with the place's running count (12-30)
//   POST /account/api/requests/update    { id, text, kind, ref }   only while it is still 'received'
//   POST /account/api/requests/withdraw  { id }           only while it is still 'received'; the record is deleted
//   GET  /account/api/count                               public: { accounts }, how many accounts there are; the
//                                                         home page adds it to the number of digest subscribers
//   GET  /account/api/requests/live                       public: names and dates of skills built from requests,
//                                                         never who asked or what they wrote
//   GET  /account/api/points                              the signed-in reader's MCP points: { balance, granted, spent, calls }.
//                                                         Read only: the MCP service (points.mjs) keeps the ledger
//   GET  /account/api/keys                                the public key that checks a session
//   GET  /account/api/ended                               public: the suspended accounts, each as a hash of its id,
//                                                         for whoever checks a session away from here (auth.mjs)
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
//   FPR_ACCOUNT_MAILS_PER_DAY   different addresses mailed a code in a day (the UTC day: 8:00 to 8:00 Beijing time, as the
//                               mailbox counts it); default 150. The Feishu mailbox that sends the codes allows 200
//                               different outside recipients a day at its current tier and also sends the digest's
//                               confirmations, so 50 are left for those. Raise it with the mail service's own limit
//   FPR_ACCOUNT_CODES_PER_ADDRESS_HOUR   codes asked from one network address in an hour; default 300 (a room of readers
//                               on one Wi-Fi shares one address)
//   FPR_ACCOUNT_REQUESTS_PER_MINUTE      calls from one network address in a minute, all of them; default 3000 (each page a
//                               reader opens makes two: a room of a few hundred refreshing at once stays under it)
//   FPR_ACCOUNT_PASSWORD_PER_ADDRESS     password sign-ins tried from one network address in 15 minutes; default 300
//   FPR_ACCOUNT_SEND_CONCURRENCY         code mails going out at once; default 4. The rest wait their turn, 10 seconds at
//                               most, then are told to try again (mail_busy) without it counting against them
//   FPR_ACCOUNT_POINTS_DIR      the MCP service's state directory (where points.mjs keeps points.json), when it is on
//                               this machine: this service only reads the file and needs read access to it
//   FPR_ACCOUNT_POINTS_URL      otherwise the MCP service's own balance address, e.g. http://127.0.0.1:8732/api/v1/account:
//                               the reader's session cookie is passed on and that service answers. Neither set: the page
//                               says the balance cannot be read
//   FPR_POINTS_GRANT            what a new account is given (the same setting the MCP service reads); default 1000
//   FPR_ACCOUNT_REQUESTS_FILE   where readers' requests are kept; default requests.json in FPR_ACCOUNT_STATE_DIR.
//                               Only this service writes it. To answer a request, edit its record there by hand
//                               (status, reply, reason, skill_ids, skill_name, live_url): the file is read on every call.
//
// Passwords are optional (12-28): sign-up stays code-only, a reader may add one on the personal page.
// Logto's own password check has no rate limit of its own, so this service counts tries.
import http from 'node:http'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { SignJWT, jwtVerify, generateKeyPair, exportJWK, importJWK, calculateJwkThumbprint } from 'jose'
import { isEntry } from './entry.mjs'
import { packs as PACKS, skills as SKILLS } from './reader-skills.mjs'
import { pointsConfig } from './points.mjs'
import { signupStats, alerter, sendQueue, pacedNotifier, ALERT_KINDS, LIMIT_REASONS, MAILER_WINDOW } from './account-stats.mjs'
import os from 'node:os'
import { PURPOSES as PURPOSE_TEXT } from '../docs/.vitepress/theme/components/auth/purposes.mjs'
import { SHOWCASE, VOTE_IDS } from '../docs/.vitepress/theme/components/agent/showcase.mjs'
import { WISHES, WISH_IDS } from '../docs/.vitepress/theme/components/openWishes.mjs'
import { isDisposable, disposableListProblem } from './disposable.mjs'

const MAX_BODY = 8 * 1024
const MAX_SETTINGS = 64 * 1024   // the reading list may hold 200 pages with their titles
export const COOKIE = 'iqf_session'
export const SESSION_AUDIENCE = 'iqf-site'
const SIGNUP_AUDIENCE = 'iqf-signup'
// 'industry' is the old name of finance + tech (before 12-29); accounts that hold it keep it.
export const ROLES = ['student', 'faculty', 'finance', 'tech', 'public', 'other', 'industry']
export const PASSWORD_MIN = 8, PASSWORD_MAX = 128
export const PASSWORD_TRIES = 5, PASSWORD_FAILS_PER_MINUTE = 10
export const SIGNUPS_PER_ADDRESS_ALERT = 3
// The site's one rule for an address (docs/.vitepress/theme/emailRule.mjs, kept equal by a test there): letters,
// digits and . _ % + - only. Mail servers refuse other characters ("501 Bad address syntax", 12-30).
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/
// The login service's answer when the mail server would not take the address (12-30): the reader's address, not us.
const REFUSED_ADDRESS = /recipients were rejected|\b(501|550|553)\b[^"]*(address|recipient|mailbox|user)/i
// The mail service saying it has sent too much today (looked for before the above: "550 ... user ... quota exceeded"
// would read as a refused address). Feishu's exact wording is not known (12-30), so the usual words of mail services.
const MAILBOX_FULL = /quota|exceed|too many (mails|emails|messages|recipients)|rate.?limit|frequen|sending limit|daily (user )?sending|超出|上限|频率|过多|频繁/i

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
    pointsDir: env.FPR_ACCOUNT_POINTS_DIR || '', pointsUrl: env.FPR_ACCOUNT_POINTS_URL || '', pointsGrant: pointsConfig(env).grant,
    wishesFile: env.FPR_ACCOUNT_STATE_DIR ? join(env.FPR_ACCOUNT_STATE_DIR, 'wishes.json') : '',
    requestsFile: env.FPR_ACCOUNT_REQUESTS_FILE || (env.FPR_ACCOUNT_STATE_DIR ? join(env.FPR_ACCOUNT_STATE_DIR, 'requests.json') : ''),
    origins: new Set([new URL(url).origin, ...list(env.FPR_ACCOUNT_ORIGINS)]),
    cookieDomain: env.FPR_ACCOUNT_COOKIE_DOMAIN || '',
    // Who may read the reader summary on the admin dashboard (GET /admin/readers, 12-30): the platform's own
    // addresses, signed in on the site like any reader. Empty: nobody, the dashboard says it is not set up.
    admins: new Set(list(env.FPR_ACCOUNT_ADMINS).map(email => email.toLowerCase())),
    // The key the dashboard's own server sends (header X-Dashboard-Key) to read the same summary, so the platform
    // sees it as soon as the dashboard is open, without signing in on the site (12-30). Shorter than 32: not used.
    dashboardKey: String(env.FPR_ACCOUNT_DASHBOARD_KEY || '').trim().length >= 32 ? String(env.FPR_ACCOUNT_DASHBOARD_KEY).trim() : '',
    feishu: { url: String(env.FPR_ACCOUNT_FEISHU_WEBHOOK || '').trim(), secret: String(env.FPR_ACCOUNT_FEISHU_SECRET || '').trim() },
    // New accounts go to their own group when it is set (the one that already hears of new subscriptions);
    // without it they go where readers' requests go.
    // Added to the number of accounts in the message about a new one, so the count goes on from the readers
    // who subscribed before sign-in opened. 42: the first account after 12-30 is told as the 49th (the 7 accounts
    // that existed then include our own test ones).
    signupBase: Number.isSafeInteger(Number(env.FPR_ACCOUNT_SIGNUP_BASE ?? 42)) ? Math.max(0, Number(env.FPR_ACCOUNT_SIGNUP_BASE ?? 42)) : 42,
    signupFeishu: { url: String(env.FPR_ACCOUNT_SIGNUP_FEISHU_WEBHOOK || '').trim(), secret: String(env.FPR_ACCOUNT_SIGNUP_FEISHU_SECRET || '').trim() },
    sessionDays: number('FPR_ACCOUNT_SESSION_DAYS', 30),
    mailsPerDay: number('FPR_ACCOUNT_MAILS_PER_DAY', 150),
    codesPerAddressHour: number('FPR_ACCOUNT_CODES_PER_ADDRESS_HOUR', 300),
    requestsPerMinute: number('FPR_ACCOUNT_REQUESTS_PER_MINUTE', 3000),
    passwordPerAddress: number('FPR_ACCOUNT_PASSWORD_PER_ADDRESS', 300),
    sendConcurrency: number('FPR_ACCOUNT_SEND_CONCURRENCY', 4),
    statsFile: env.FPR_ACCOUNT_STATE_DIR ? join(env.FPR_ACCOUNT_STATE_DIR, 'signup-stats.json') : '',
  }
}

/** What the page is told when a request is refused: a short code it turns into words, and how long to wait. */
export class AccountError extends Error {
  constructor(status, error, extra = {}) { super(error); this.status = status; this.error = error; this.extra = extra }
}

/** An address as it is kept: trimmed and in lower case. Throws when it is not an address. */
export function cleanEmail(value) {
  // as the page tidies it (emailRule.mjs tidyEmail): full-width characters made plain, 。 a dot, no spaces
  const email = typeof value === 'string'
    ? value.normalize('NFKC').replace(/[。｡]/g, '.').replace(/[\s\u00AD\u200B-\u200F\u2060\uFEFF]/g, '').toLowerCase() : ''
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
export const PURPOSES = [...PACKS.slice(1).map(pack => pack.id), 'learning']   // the skill packs' ids, and one for learners
const QUESTION = /^[a-z][a-z_]{0,23}$/, OPTION = /^[a-z0-9][a-z0-9-]{0,39}$/
const OVERVIEW_BLOCKS = ['updates', 'deadlines', 'saved', 'news', 'skills']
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
  // What the reader uses the site for, asked once after the first sign-in. No field: not asked yet; []: asked, nothing chosen.
  purposes(v) {
    const picked = ids(v, PURPOSES.length, 'purposes')
    if (!picked.every(id => PURPOSES.includes(id))) throw bad('purposes')
    return picked
  },
  // The finer questions under each purpose: { quant: { asset: ['options', 'other'], asset_other: '外汇' } }.
  purpose_detail(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad('purpose_detail')
    const out = {}
    for (const [purpose, answers] of Object.entries(v)) {
      if (!PURPOSES.includes(purpose) || !answers || typeof answers !== 'object' || Array.isArray(answers) || Object.keys(answers).length > 12) throw bad('purpose_detail')
      const group = {}
      for (const [question, answer] of Object.entries(answers)) {
        if (!QUESTION.test(question)) throw bad('purpose_detail')
        if (question.endsWith('_other')) {
          if (typeof answer !== 'string') throw bad('purpose_detail')
          const text = plain(answer, 30)
          if (text) group[question] = text
        } else group[question] = ids(answer, 12, 'purpose_detail', OPTION)
      }
      out[purpose] = group
    }
    return out
  },
  purpose_note(v) { if (typeof v !== 'string') throw bad('purpose_note'); return plain(v, 100) },
  // The blocks the reader keeps on the overview of the personal page, in the page's own order. No field: the page's default.
  overview(v) {
    const picked = ids(v, OVERVIEW_BLOCKS.length, 'overview')
    if (!picked.every(id => OVERVIEW_BLOCKS.includes(id))) throw bad('overview')
    return picked
  },
  // Which of those blocks sit in the wide left column; the others are in the narrow right one.
  // When the overview next reminds the reader to look over the areas and digest sections that were set for them:
  // a date ('+' after it once they have put it off before), or 'done' once they have changed either themselves.
  setup_nudge(v) {
    if (v !== 'done' && !(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}\+?$/.test(v))) throw bad('setup_nudge')
    return v
  },
  overview_left(v) {
    const picked = ids(v, OVERVIEW_BLOCKS.length, 'overview_left')
    if (!picked.every(id => OVERVIEW_BLOCKS.includes(id))) throw bad('overview_left')
    return picked
  },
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

// What Logto writes in its log each time its own sign-in page mails a code (seen in its log table, 12-31).
export const LOGTO_CODE_KEYS = ['SignIn', 'Register', 'ForgotPassword'].map(event => 'Interaction.' + event + '.Verification.EmailVerificationCode.Create')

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
      if (response.ok) return 'sent'
      const text = await response.text().catch(() => '')
      if (MAILBOX_FULL.test(text)) throw new AccountError(429, 'mail_full', { mailbox: true })
      if (response.status === 400 && REFUSED_ADDRESS.test(text)) throw new AccountError(400, 'email_rejected')
      // An answer, so nothing went out: the reader may ask again at once (a timeout may have sent it, and is not marked).
      throw Object.assign(new Error('login service refused to send a code: HTTP ' + response.status + ' ' + text.slice(0, 300)), { answered: true })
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
      const response = await api('/users', { method: 'POST', body: { primaryEmail: email, customData: { ...(role && { role }), ...(affiliation && { affiliation }), terms_accepted_at: acceptedAt, signed_up_on: 'site' } } })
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
    /** Every account, a hundred a page: for the reader summary on the admin dashboard. */
    async all() {
      const out = []
      for (let page = 1; page <= 1000; page++) {
        const response = await api('/users?' + new URLSearchParams({ page: String(page), page_size: '100' }))
        if (!response.ok) throw await failed('user list', response)
        const batch = await response.json()
        out.push(...batch)
        if (batch.length < 100) break
      }
      return out
    },
    /**
     * How many codes Logto's own sign-in page mailed since `since` (ms): its log, newest first, for the three ways
     * the page sends one (12-31). The site's codes go through the management API and are not in these keys.
     */
    async pageCodesSince(since) {
      let n = 0
      for (const key of LOGTO_CODE_KEYS) {
        for (let page = 1; page <= 20; page++) {
          const response = await api('/logs?logKey=' + encodeURIComponent(key) + '&page=' + page + '&page_size=100')
          if (!response.ok) throw await failed('log', response)
          const rows = await response.json()
          if (!Array.isArray(rows)) throw new Error('login service log: not a list')
          for (const row of rows) if (Number(row.createdAt) >= since && row.payload?.result === 'Success') n++
          if (rows.length < 100 || rows.some(row => Number(row.createdAt) < since)) break
        }
      }
      return n
    },
    /** How many accounts there are. Logto reports the total of a list in a header. */
    async count() {
      const response = await api('/users?page_size=1')
      if (!response.ok) throw await failed('user count', response)
      const total = Number(response.headers.get('total-number'))
      if (!Number.isSafeInteger(total) || total < 0) throw new Error('login service user count: no Total-Number header')
      return total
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

// ---- MCP points, to show on the personal page (12-29) ----
// The ledger belongs to the MCP service (points.mjs); nothing here ever writes it. An account that has not
// called a tool yet has no entry there and is shown the full gift, which is what it will get on its first call.
const pointsView = entry => ({ balance: entry.balance, granted: entry.granted, spent: entry.spent, calls: entry.calls })
const wholePoints = entry => entry && ['balance', 'granted', 'spent', 'calls'].every(k => Number.isInteger(entry[k]) && entry[k] >= 0)
export function pointsReader(config, { fetch: get = fetch } = {}) {
  if (config.pointsDir) return async account => {
    const file = join(config.pointsDir, 'points.json')
    const text = await readFile(file, 'utf8').catch(async error => {
      // No ledger yet in a directory that is there: nobody has called a tool. No directory: a wrong setting.
      if (error.code === 'ENOENT' && (await stat(config.pointsDir).catch(() => null))?.isDirectory()) return null
      throw error
    })
    const entry = text === null ? null : JSON.parse(text)?.accounts?.[account]
    if (entry === undefined || entry === null) return { balance: config.pointsGrant, granted: config.pointsGrant, spent: 0, calls: 0 }
    if (!wholePoints(entry)) throw new Error('points.json: the entry of ' + account + ' is not as expected')
    return pointsView(entry)
  }
  if (config.pointsUrl) return async (account, cookie) => {
    const response = await get(config.pointsUrl, { headers: { cookie: COOKIE + '=' + cookie, accept: 'application/json' }, signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error('points: HTTP ' + response.status)
    const body = await response.json()
    if (body?.account !== account || !wholePoints(body.points)) throw new Error('points: unexpected answer')
    return pointsView(body.points)
  }
  return null
}

// ---- What readers ask us to build (12-29) ----
// One JSON file, written only here: to a temporary file first, then renamed over the old one, so a crash
// never leaves half a file. It is read again on every call, so a record edited by hand (the status, the
// reply) shows at once and is not overwritten by what this process remembered.
// ---- Telling the team in Feishu (12-29) ----
// A reader's request, and its later change or withdrawal, is posted to an internal Feishu group through a
// custom group bot (the same kind the subscription service uses). Without FPR_ACCOUNT_FEISHU_WEBHOOK nothing
// is sent. FPR_ACCOUNT_FEISHU_SECRET is needed only when the bot has "signature verification" on.
// A failed post is logged and never reaches the reader: their request is already kept.
// New accounts are told to the group of FPR_ACCOUNT_SIGNUP_FEISHU_WEBHOOK (and ..._SECRET) when that is set,
// so they sit beside the new subscriptions; without it, to the group above.
/** The live site: a new account there needs no "which site" line; one from a test site says so. */
const LIVE_SITE = 'quant.hfthnu.com'
const KIND_NAMES = { pack: '整套技能', method: '具体方法', data: '数据', other: '其他', issue: '网站问题', idea: '改进建议' }
const ROLE_NAMES = { student: '学生', faculty: '高校教师或研究人员', finance: '金融机构从业者', tech: '科技公司从业者', public: '政府与监管', other: '其他', industry: '业界从业者' }
export function feishuBody(text, secret, seconds) {
  const body = { msg_type: 'text', content: { text } }
  if (!secret) return body
  // Feishu's rule: the key of the HMAC is "<timestamp>\n<secret>", the message is empty.
  return { ...body, timestamp: String(seconds), sign: createHmac('sha256', seconds + '\n' + secret).update('').digest('base64') }
}
/** What the group reads. `what`: 'new' | 'changed' | 'withdrawn'. */
export function requestNotice(what, request, reader) {
  const head = { new: '读者意见', changed: '读者修改了意见', withdrawn: '读者撤回了意见' }[what]
  const who = [reader.email, ROLE_NAMES[reader.role], reader.affiliation].filter(Boolean).join('｜')
  return [head + '｜' + (KIND_NAMES[request?.kind] || '其他'), request?.text, request?.ref && '参考：' + request.ref, who && '来自：' + who].filter(Boolean).join('\n')
}
// A new account (12-30): one message once the reader has been through the two onboarding pages, or, when they
// have not after UNFINISHED_AFTER, one that says so. The test sites share the login service, hence the site.
const PURPOSE_BY_ID = new Map(PURPOSE_TEXT.map(p => [p.id, p]))
function purposeLines(settings) {
  const picked = Array.isArray(settings.purposes) ? settings.purposes : []
  if (!picked.length) return []
  const lines = ['用途：' + picked.map(id => PURPOSE_BY_ID.get(id)?.zh || id).join('、')]
  for (const id of picked) {
    const purpose = PURPOSE_BY_ID.get(id), answers = settings.purpose_detail?.[id] || {}
    const parts = (purpose?.questions || []).map(q => {
      const names = (answers[q.id] || []).map(o => o === 'other' ? (answers[q.id + '_other'] || '其他') : (q.options.find(x => x.id === o)?.zh || o))
      return names.length ? q.zh + ' ' + names.join('、') : ''
    }).filter(Boolean)
    if (parts.length) lines.push('　' + (purpose?.zh || id) + '：' + parts.join('；'))
  }
  return lines
}
/** What the group reads about a new account. `page`: 'zh' | 'en', the site the reader signed up on. */
export function signupNotice({ email, site, page, user, finished, accounts, base = 0 }) {
  const data = user?.customData || {}, settings = (data.site && typeof data.site === 'object') ? data.site : {}
  return [
    '新注册｜引导' + (finished ? '已填完' : '未填完（注册 30 分钟后还没填完两页）'),
    '邮箱：' + email,
    '身份：' + (ROLE_NAMES[data.role] || '未填'),
    '单位：' + (data.affiliation || '未填'),
    page && '注册页面：' + (page === 'en' ? '英文站' : '中文站'),
    ...(finished ? purposeLines(settings) : []),
    finished && settings.purpose_note && '补充：' + settings.purpose_note,
    site && site !== LIVE_SITE && '测试站：' + site,
    // The readers who subscribed before sign-in opened (a fixed number, FPR_ACCOUNT_SIGNUP_BASE) plus every
    // account, counted by the login service itself (12-30).
    Number.isSafeInteger(accounts) && accounts > 0 && '注册合计 ' + (base + accounts) + ' 人',
  ].filter(Boolean).join('\n')
}
/** Whether the key sent matches the one set, in the same time whatever it is; never when none is set. */
export function sameKey(sent, set) {
  if (!set) return false
  const a = createHash('sha256').update(String(sent)).digest(), b = createHash('sha256').update(String(set)).digest()
  return timingSafeEqual(a, b)
}

/** The reader summary on the admin dashboard (12-30): each account's answers and every request, in words. */
const when = value => { const t = typeof value === 'number' ? value : Date.parse(value); return Number.isFinite(t) ? new Date(t).toISOString() : null }
export function readerSummary(accounts, requests, at) {
  const counts = { purposes: {}, roles: {} }
  const readers = accounts.map(user => {
    const data = user.customData || {}, settings = (data.site && typeof data.site === 'object' && !Array.isArray(data.site)) ? data.site : {}
    const purposes = Array.isArray(settings.purposes) ? settings.purposes : null
    const role = ROLE_NAMES[data.role] || null
    for (const id of purposes || []) { const name = PURPOSE_BY_ID.get(id)?.zh || id; counts.purposes[name] = (counts.purposes[name] || 0) + 1 }
    counts.roles[role || '未填'] = (counts.roles[role || '未填'] || 0) + 1
    return {
      id: user.id, email: user.primaryEmail || null, created_at: when(user.createdAt), last_sign_in_at: when(user.lastSignInAt), suspended: Boolean(user.isSuspended),
      role, affiliation: typeof data.affiliation === 'string' && data.affiliation ? data.affiliation : null,
      onboarded: purposes !== null && Boolean(data.role),
      purposes: (purposes || []).map(id => PURPOSE_BY_ID.get(id)?.zh || id),
      details: purposeLines(settings).slice(1).map(l => l.trim()),
      note: typeof settings.purpose_note === 'string' && settings.purpose_note ? settings.purpose_note : null,
      language: settings.language || null,
    }
  }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  return {
    at: new Date(at).toISOString(), accounts: readers.length, onboarded: readers.filter(r => r.onboarded).length, ...counts,
    readers,
    requests: requests.map(r => ({ id: r.id, created_at: r.created_at, kind: KIND_NAMES[r.kind] || '其他', text: r.text, ref: r.ref || null,
      status: r.status, email: r.email, reply: r.reply || null })),
  }
}
// ---- Wishes (12-30) ----
// The three places a reader says what they want next: the "mail me when it opens" button (launch), the vote on the
// agent page (agent-vote, at most VOTE_MAX picks) and the dots on the open-and-data page (open-wish, one at a time).
// Each click is told to the feedback group with who clicked and the running count of the place. A count is the
// number of people whose latest choice includes the item: a signed-in reader by account, anyone else by a salted
// hash of their address and browser, so voting again or taking a wish back never counts twice.
export const WISH_AREAS = {
  launch: { name: '正式开通后邮件通知我', items: ['launch'] },
  'agent-vote': { name: 'Agent 接入页投票', items: VOTE_IDS },
  'open-wish': { name: '开源与数据页许愿', items: WISH_IDS },
}
const WISH_NAMES = new Map([
  ...VOTE_IDS.map(id => [id, SHOWCASE.zh?.vote?.options?.[id]?.[0] || id]),
  ...Object.values(WISHES).flat().map(([id, zh]) => [id, zh]),
])
const WISH_GROUPS = { repro: '复现', data: '数据', factors: '因子' }
const wishName = id => WISH_NAMES.get(id) || id
/** Checks what a page sent: the place, the items picked there, and for one item whether it was turned on or off. */
export function cleanWish(body) {
  const area = WISH_AREAS[body?.area] ? body.area : null
  if (!area) throw new AccountError(400, 'wish_invalid', { field: 'area' })
  const allowed = WISH_AREAS[area].items
  const items = area === 'launch' ? ['launch'] : body.items
  if (!Array.isArray(items) || !items.every(id => allowed.includes(id))) throw new AccountError(400, 'wish_invalid', { field: 'items' })
  const picked = [...new Set(items)]
  if (area === 'agent-vote' && (!picked.length || picked.length > 2)) throw new AccountError(400, 'wish_invalid', { field: 'items' })
  if (area !== 'agent-vote' && (picked.length !== 1 || typeof body.on !== 'boolean')) throw new AccountError(400, 'wish_invalid', { field: 'on' })
  const path = typeof body.path === 'string' && body.path.startsWith('/') ? body.path.slice(0, 120) : null
  return { area, items: picked, on: area === 'agent-vote' ? true : body.on, path }
}
export function wishStore(file) {
  let queue = Promise.resolve(), memory = null
  async function load() {
    const data = file ? await readFile(file, 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return null; throw error }) : memory
    return { salt: typeof data?.salt === 'string' ? data.salt : randomBytes(16).toString('hex'), picks: data?.picks && typeof data.picks === 'object' ? data.picks : {} }
  }
  async function save(data) {
    if (!file) { memory = data; return }
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const temporary = file + '.' + process.pid + '.tmp'
    await writeFile(temporary, JSON.stringify(data) + '\n', { mode: 0o600 })
    await rename(temporary, file)
  }
  const counts = (data, area) => {
    const out = Object.fromEntries(WISH_AREAS[area].items.map(id => [id, 0]))
    for (const items of Object.values(data.picks[area] || {})) for (const id of items) if (id in out) out[id]++
    return out
  }
  return {
    /** Records one click; `who` is { account } or { anonymous: 'address|browser' }. Returns the place's counts. */
    record(who, { area, items, on }) {
      const job = queue.then(async () => {
        const data = await load()
        const key = who.account ? 'a:' + who.account : 'v:' + createHmac('sha256', data.salt).update(who.anonymous || '').digest('hex').slice(0, 24)
        const place = data.picks[area] || (data.picks[area] = {})
        const had = place[key] || []
        const now = area === 'agent-vote' ? items : on ? [...new Set([...had, ...items])] : had.filter(id => !items.includes(id))
        if (now.length) place[key] = now; else delete place[key]
        await save(data)
        return counts(data, area)
      })
      queue = job.catch(() => {})
      return job
    },
  }
}
/** What the feedback group reads about one click. */
export function wishNotice({ area, items, on, path }, reader, counts) {
  const who = reader ? [reader.email, ROLE_NAMES[reader.role], reader.affiliation].filter(Boolean).join('｜') : '未登录访客'
  const names = items.map(wishName).join('、')
  if (area === 'launch') {
    return [(on ? '许愿｜正式开通后邮件通知我' : '取消开通提醒'), '来自：' + who, path && '页面：' + path, '本区累计 ' + counts.launch + ' 人'].filter(Boolean).join('\n')
  }
  if (area === 'agent-vote') {
    return ['许愿｜Agent 接入页投票', '来自：' + who, '选了：' + names,
      '本区累计：' + VOTE_IDS.map(id => wishName(id) + ' ' + counts[id]).join('｜')].join('\n')
  }
  const lines = Object.entries(WISHES).map(([group, list]) => {
    const some = list.filter(([id]) => counts[id] > 0).map(([id]) => wishName(id) + ' ' + counts[id])
    return some.length ? '　' + (WISH_GROUPS[group] || group) + '：' + some.join('｜') : ''
  }).filter(Boolean)
  return ['许愿｜开源与数据页', '来自：' + who, (on ? '许愿：' : '取消许愿：') + names, '本区累计：' + (lines.length ? '' : '暂无'), ...lines].join('\n')
}
export function feishuNotifier({ url, secret } = {}, { fetch: post = fetch, now = () => Date.now() } = {}) {
  return async text => {
    if (!url) return false
    try {
      const response = await post(url, { method: 'POST', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json' },
        body: JSON.stringify(feishuBody(text, secret, Math.floor(now() / 1000))) })
      const answer = await response.json().catch(() => ({}))
      if (!response.ok || (answer.code ?? 0) !== 0) { console.error('feishu rejected: HTTP ' + response.status + ', code ' + answer.code); return false }
      return true
    } catch (error) { console.error('feishu post failed: ' + (error?.name || 'error')); return false }
  }
}

export const REQUEST_KINDS = ['pack', 'method', 'data', 'other', 'issue', 'idea']   // the last two: about the site itself, from the personal page
export const REQUEST_STATUSES = ['received', 'reviewing', 'scheduled', 'live', 'declined']
export const REQUEST_LIMITS = { text: 300, ref: 500, perDay: 5, open: 10, perAccount: 200 }
const line = (value, limit) => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, limit + 1) : ''

/** The three things a reader writes, checked. */
export function cleanRequest(body) {
  const text = line(body.text, REQUEST_LIMITS.text)
  if (!text || text.length > REQUEST_LIMITS.text) throw new AccountError(400, 'request_invalid', { field: 'text' })
  const kind = body.kind === undefined || body.kind === '' ? 'other' : body.kind
  if (!REQUEST_KINDS.includes(kind)) throw new AccountError(400, 'request_invalid', { field: 'kind' })
  const ref = body.ref === undefined ? '' : line(body.ref, REQUEST_LIMITS.ref)
  if (body.ref !== undefined && typeof body.ref !== 'string' || ref.length > REQUEST_LIMITS.ref) throw new AccountError(400, 'request_invalid', { field: 'ref' })
  return { text, kind, ref }
}

export function requestStore(file, { now = () => Date.now() } = {}) {
  let queue = Promise.resolve()
  const stamp = () => new Date(now()).toISOString()
  async function load() {
    const data = file ? await readFile(file, 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return null; throw error }) : memory
    return { requests: Array.isArray(data?.requests) ? data.requests : [], quota: data?.quota && typeof data.quota === 'object' ? data.quota : {} }
  }
  let memory = null   // without a file (tests, a service started without a state directory) requests live as long as the process
  async function save(data) {
    if (!file) { memory = data; return }
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const temporary = file + '.' + process.pid + '.tmp'
    await writeFile(temporary, JSON.stringify(data, null, 1) + '\n', { mode: 0o600 })
    await rename(temporary, file)
  }
  // One change at a time: read, change, write.
  const change = work => { const job = queue.then(async () => { const data = await load(); const answer = await work(data); if (answer?.write !== false) await save(data); return answer }); queue = job.catch(() => {}); return job }
  const mine = (data, account) => data.requests.filter(r => r.account === account).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  const view = ({ account, email, ...rest }) => ({ ...rest, status: REQUEST_STATUSES.includes(rest.status) ? rest.status : 'received', skill_ids: Array.isArray(rest.skill_ids) ? rest.skill_ids : [] })
  return {
    async list(account) { return mine(await load(), account).map(view) },
    /** Every request with who sent it, newest first: for the admin dashboard. */
    async all() { return (await load()).requests.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(r => ({ ...view(r), email: r.email || null, account: r.account })) },
    create(account, email, fields) {
      return change(data => {
        const own = mine(data, account), today = stamp().slice(0, 10)
        // The same words within a day: show the one that is there instead of making another.
        const twin = own.find(r => r.text === fields.text && now() - Date.parse(r.created_at) < 86400_000)
        if (twin) return { write: false, request: view(twin), duplicate: true }
        // Five a day, withdrawn ones counted too; ten waiting to be read; two hundred in all.
        const [day, n] = Array.isArray(data.quota[account]) ? data.quota[account] : []
        const used = day === today ? n : 0
        if (used >= REQUEST_LIMITS.perDay) throw new AccountError(429, 'request_daily')
        if (own.filter(r => r.status === 'received').length >= REQUEST_LIMITS.open) throw new AccountError(429, 'request_open')
        if (own.length >= REQUEST_LIMITS.perAccount) throw new AccountError(429, 'request_open')
        for (const key of Object.keys(data.quota)) if (data.quota[key]?.[0] !== today) delete data.quota[key]
        data.quota[account] = [today, used + 1]
        const request = { id: 'rq_' + randomBytes(8).toString('hex'), account, email: email || null, created_at: stamp(), updated_at: stamp(),
          ...fields, status: 'received', reason: '', reply: '', skill_ids: [], skill_name: '', live_url: '' }
        data.requests.push(request)
        return { request: view(request) }
      })
    },
    /** Changes or (fields === null) deletes a request of this account, only while nobody has started on it. */
    edit(account, id, fields) {
      return change(data => {
        const at = data.requests.findIndex(r => r.id === id && r.account === account)
        if (at < 0) throw new AccountError(404, 'request_missing')
        if (data.requests[at].status !== 'received') throw new AccountError(409, 'request_locked')
        if (fields === null) { data.requests.splice(at, 1); return { ok: true } }
        Object.assign(data.requests[at], fields, { updated_at: stamp() })
        return { request: view(data.requests[at]) }
      })
    },
    /** What anyone may see: the skills that came out of requests, and when. */
    async live() {
      const name = r => typeof r.skill_name === 'string' && r.skill_name.trim() ? { name: r.skill_name.trim().slice(0, 80) }
        : (list => list.length ? { name: list.map(s => s.zh).join('、'), name_en: list.map(s => s.en).join(', ') } : null)(SKILLS.filter(s => Array.isArray(r.skill_ids) && r.skill_ids.includes(s.id)))
      return (await load()).requests.filter(r => r.status === 'live').map(r => ({ ...name(r), date: String(r.live_at || r.updated_at || '').slice(0, 10),
        ...(typeof r.live_url === 'string' && /^(?:\/(?!\/)|https:\/\/)/.test(r.live_url) && { url: r.live_url }) }))
        .filter(item => item.name && /^\d{4}-\d{2}-\d{2}$/.test(item.date)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50)
    },
  }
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

// Requests that failed inside the service (not a reader's mistake, not a limit): this many in this long is told to the group.
export const INNER_ERRORS_ALERT = 5, INNER_ERRORS_WINDOW = 5 * 60_000

/** The request handler. `users` is logtoUsers() or a stand-in with the same functions; `key` is sessionKey(). */
export function createAccountApp(config, { key, users = config.management ? logtoUsers(config) : null, now = () => Date.now(), requests = requestStore(config.requestsFile, { now }), points = pointsReader(config), notify = pacedNotifier(feishuNotifier(config.feishu)), notifySignup = config.signupFeishu?.url ? pacedNotifier(feishuNotifier(config.signupFeishu)) : notify, log = line => console.log(JSON.stringify(line)), wishes = wishStore(config.wishesFile), signupWait = { unfinished: 30 * 60_000, settle: 15_000 }, alertNotify = notify, sendWait = 10_000 } = {}) {
  const secure = config.url.startsWith('https://')
  const base = new URL(config.url).pathname.replace(/\/$/, '') + '/api'
  const seconds = () => Math.floor(now() / 1000)
  let counted = null, summarized = null, ended = null
  const stats = signupStats({ file: config.statsFile, now, limit: config.mailsPerDay })
  const sending = sendQueue(config.sendConcurrency || 4, sendWait)
  const alert = alerter(alertNotify, { now })
  const started = now()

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
      const n = Math.max(0, (seen.get(who) || 0) + add)
      if (add) seen.set(who, n)
      return { n, wait: Math.ceil((start + length - now()) / 1000) }
    }
  }
  const perMinute = counter(60_000), codesPerAddress = counter(3600_000), codesPerEmail = counter(3600_000), tries = counter(900_000)
  const passwordTries = counter(900_000), passwordCallers = counter(900_000), passwordFails = counter(60_000), signupCallers = counter(86400_000), wishCallers = counter(60_000)
  const innerErrors = counter(INNER_ERRORS_WINDOW)
  const lastCode = new Map()   // email -> when a code was last mailed
  const hostOf = req => { try { return new URL(String(req.headers.origin || '')).host } catch { return '' } }
  // New accounts not yet told to the group, by account id. Kept in memory: a restart in those 30 minutes loses the message.
  const newcomers = new Map()
  const tellSignup = async (id, finished) => {
    const one = newcomers.get(id)
    if (!one) return
    newcomers.delete(id)
    clearTimeout(one.timer)
    try {
      const user = await users.get(id)
      const accounts = await users.count().catch(() => null)
      await notifySignup(signupNotice({ email: one.email, site: one.site, page: one.page, user, finished, accounts, base: config.signupBase }))
    } catch (error) { console.error('sign-up notice failed: ' + (error?.message || error)) }
  }
  const callerOf = req => String(req.headers['x-real-ip'] || req.socket.remoteAddress || 'unknown').slice(0, 64)
  const tooMany = wait => new AccountError(429, 'too_many', { retry_in: wait })
  // A code refused by our own limits: counted, logged with why (the address's domain only), told when there are many.
  const refuse = (req, email, reason, error) => {
    stats.limited(reason)
    event(req, 'code', { domain: email.split('@')[1], outcome: 'limited', reason })
    const n = stats.limitedThisHour()
    if (n >= 50) alert('limited_many', { value: n })
    return error
  }
  // The day's limit reached: the page says so and when it opens again, instead of "the service cannot be reached".
  const mailFull = () => new AccountError(429, 'mail_full', { resets_at: stats.view().resets_at })
  // Who may read the dashboard's numbers: the dashboard's server with its key, or a platform address signed in.
  async function dashboardCaller(req) {
    const sent = String(req.headers['x-dashboard-key'] || '')
    if (sent) {
      if (!sameKey(sent, config.dashboardKey)) throw new AccountError(403, 'bad_key')
      return 'dashboard'
    }
    const reader = await requester(req)
    if (!reader.email || !config.admins.has(reader.email.toLowerCase())) throw new AccountError(403, config.admins.size ? 'not_admin' : 'no_admins')
    return reader.id
  }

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
  // Who is asking, for the requests: the session, and the account behind it when the login service can be asked.
  async function requester(req) {
    const claims = await checked(cookieOf(req), SESSION_AUDIENCE)
    if (!claims?.sub) throw new AccountError(401, 'signed_out')
    if (!users) return { id: claims.sub, email: claims.email || null }
    const user = await profileOf(claims.sub)
    if (!user || user.isSuspended) throw new AccountError(401, 'signed_out')
    return { id: user.id, email: user.primaryEmail || claims.email || null, role: user.customData?.role, affiliation: user.customData?.affiliation }
  }

  const routes = {
    async 'POST /code'(req, res) {
      need()
      const email = cleanEmail((await readJson(req)).email)
      const caller = callerOf(req)
      // A throwaway mailbox: no code, and the reader is asked for a lasting address (disposable.mjs).
      if (disposableListProblem()) alert('disposable_off', { value: 1 })
      if (isDisposable(email)) { event(req, 'code', { domain: email.split('@')[1], outcome: 'disposable' }); throw new AccountError(400, 'email_disposable') }
      // One code a minute for an address, five an hour; FPR_ACCOUNT_CODES_PER_ADDRESS_HOUR from one network; and
      // FPR_ACCOUNT_MAILS_PER_DAY different addresses a day. Each refusal is counted with why.
      const since = now() - (lastCode.get(email) || 0)
      if (since < 60_000) throw refuse(req, email, 'email_minute', tooMany(Math.ceil((60_000 - since) / 1000)))
      const forEmail = codesPerEmail(email, 0), fromCaller = codesPerAddress(caller, 0)
      if (forEmail.n >= 5) throw refuse(req, email, 'email_hour', tooMany(forEmail.wait))
      if (fromCaller.n >= config.codesPerAddressHour) throw refuse(req, email, 'address_hour', tooMany(fromCaller.wait))
      if (!stats.room(email)) throw refuse(req, email, 'day_full', mailFull())
      codesPerEmail(email); codesPerAddress(caller)
      if (lastCode.size > 20000) lastCode.clear()
      const before = lastCode.get(email)
      lastCode.set(email, now())
      // Nothing went out: this one does not count against the reader, who may ask again at once. The network's
      // count stays, so a flood of refused addresses still meets that limit.
      const giveBack = () => { codesPerEmail(email, -1); if (before === undefined) lastCode.delete(email); else lastCode.set(email, before) }
      const domain = email.split('@')[1]
      let outcome
      try { outcome = await sending.run(() => users.sendCode(email)) } catch (error) {
        if (error.busy) {
          giveBack()
          refuse(req, email, 'mail_busy', null)
          const busy = stats.hourCount('mail_busy')
          if (busy >= 20) alert('mail_busy', { value: busy, window: Math.round(sendWait / 1000) })
          throw new AccountError(503, 'mail_busy', { retry_in: 30 })
        }
        // Not delivered. Several different addresses in a row is the mail service, not the readers: say so, and tell us.
        const full = error instanceof AccountError && error.error === 'mail_full'
        const rejected = error instanceof AccountError && error.error === 'email_rejected'
        if (full) stats.mailerFull()
        if (full || rejected || error.answered) giveBack()
        const suspect = stats.undelivered(email, rejected ? 'rejected' : 'failed') || full
        event(req, 'code', { domain, outcome: full ? 'mailbox_full' : rejected ? 'rejected' : 'failed', ...(suspect && { mailer: 'suspect' }) })
        if (suspect) alert('mailer', { value: stats.failing(), window: MAILER_WINDOW / 60_000, full })
        if (full) throw mailFull()
        if (suspect) throw new AccountError(503, 'mail_down')
        throw error
      }
      event(req, 'code', { domain, outcome })
      if (outcome === 'limited') throw refuse(req, email, 'login_service', tooMany(60))
      const used = stats.today()
      stats.sent(email)
      const after = stats.today(), mark = Math.ceil(config.mailsPerDay * 0.8)
      if (used < mark && after >= mark) alert('quota_80', { value: after, limit: config.mailsPerDay })
      if (used < config.mailsPerDay && after >= config.mailsPerDay) alert('quota_full', { limit: config.mailsPerDay })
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
      if (outcome !== 'ok') { stats.count('wrong'); event(req, 'verify', { ok: false, outcome }); throw new AccountError(400, outcome === 'expired' ? 'code_expired' : 'code_wrong') }
      stats.count('verified')
      const user = await users.findByEmail(email)
      if (!user) {
        event(req, 'verify', { ok: true, new: true })
        return send(req, res, 200, { signup: await signed({ sub: email }, SIGNUP_AUDIENCE, 900), email })
      }
      if (user.isSuspended) throw new AccountError(403, 'suspended')
      profiles.set(user.id, { user, until: now() + 60_000 })
      stats.count('signin')
      event(req, 'signin', { account: user.id })
      send(req, res, 200, { user: viewOf(user) }, { 'Set-Cookie': await sessionCookie(user) })
    },
    async 'POST /signup'(req, res) {
      need()
      const body = await readJson(req)
      const ticket = typeof body.ticket === 'string' ? await checked(body.ticket, SIGNUP_AUDIENCE) : null
      if (!ticket?.sub) throw new AccountError(400, 'ticket_invalid')
      if (body.accept !== true) throw new AccountError(400, 'terms_required')
      // Role and affiliation are asked after sign-in (the onboarding's second page), so they may be absent here.
      const profile = cleanProfile(body)
      const existed = await users.findByEmail(ticket.sub)   // a ticket used twice gives back the same account: told once
      const user = await users.create({ email: ticket.sub, role: profile.role, affiliation: profile.affiliation, acceptedAt: new Date(now()).toISOString() })
      if (user.isSuspended) throw new AccountError(403, 'suspended')
      profiles.set(user.id, { user, until: now() + 60_000 })
      event(req, 'signup', { account: user.id })
      if (!existed) stats.count('signup')
      // Several new accounts from one network in a day: a lecture hall, or someone making accounts in bulk.
      if (!existed) { const made = signupCallers(callerOf(req)).n; if (made >= SIGNUPS_PER_ADDRESS_ALERT) alert('signup_repeat', { value: made }) }
      if (!existed && !newcomers.has(user.id)) {
        const timer = setTimeout(() => tellSignup(user.id, false), signupWait.unfinished)
        timer.unref?.()
        newcomers.set(user.id, { email: ticket.sub, site: hostOf(req), page: body.page === 'en' || body.page === 'zh' ? body.page : null, timer })
      }
      send(req, res, 200, { user: viewOf(user), new: true }, { 'Set-Cookie': await sessionCookie(user) })
    },
    async 'POST /password-login'(req, res) {
      need()
      const body = await readJson(req)
      const email = cleanEmail(body.email)
      const password = typeof body.password === 'string' ? body.password : ''
      // Five tries an address and FPR_ACCOUNT_PASSWORD_PER_ADDRESS a network in fifteen minutes, and ten wrong
      // passwords a minute from one network (2027-01-01: eight guesses in three seconds went through); then wait,
      // or sign in with a code. A shared network's right passwords are not counted by the last one.
      const caller = callerOf(req)
      const forEmail = passwordTries(email), fromCaller = passwordCallers(caller), failing = passwordFails(caller, 0)
      if (forEmail.n > PASSWORD_TRIES) throw tooMany(forEmail.wait)
      if (fromCaller.n > config.passwordPerAddress) throw tooMany(fromCaller.wait)
      if (failing.n >= PASSWORD_FAILS_PER_MINUTE) throw tooMany(failing.wait)
      if (!password || password.length > PASSWORD_MAX) throw new AccountError(400, 'password_wrong')
      const user = await users.findByEmail(email)
      const outcome = user ? await users.checkPassword(user.id, password) : 'wrong'
      if (outcome !== 'ok') {
        if (passwordFails(caller).n >= PASSWORD_FAILS_PER_MINUTE) alert('password_guess', { value: PASSWORD_FAILS_PER_MINUTE })
        event(req, 'password_login', { ok: false })
        throw new AccountError(400, 'password_wrong')
      }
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
      // The onboarding's last save: tell the group after the digest choice that follows it has reached its service.
      const one = 'purposes' in changes && newcomers.get(user.id)
      if (one && !one.finishing) {
        one.finishing = true
        clearTimeout(one.timer)
        const timer = setTimeout(() => tellSignup(user.id, true), signupWait.settle)
        timer.unref?.()
        one.timer = timer
      }
    },
    async 'GET /points'(req, res) {
      const reader = await requester(req)
      if (!points) throw new AccountError(503, 'points_unavailable')
      let found
      // Why it could not be read stays in the log; the page says so instead of showing a number that may be wrong.
      try { found = await points(reader.id, cookieOf(req)) } catch (error) { console.error('points could not be read: ' + (error?.message || error)); throw new AccountError(503, 'points_unavailable') }
      send(req, res, 200, { points: found })
    },
    async 'POST /wish'(req, res) {
      const wish = cleanWish(await readJson(req))
      const caller = callerOf(req)
      const attempt = wishCallers(caller)
      if (attempt.n > 20) throw tooMany(attempt.wait)
      const reader = await requester(req).catch(() => null)   // a reader who is not signed in may wish too
      if (wish.area === 'launch' && !reader) throw new AccountError(401, 'signed_out')
      const counts = await wishes.record(reader ? { account: reader.id } : { anonymous: caller + '|' + String(req.headers['user-agent'] || '').slice(0, 200) }, wish)
      event(req, 'wish', { area: wish.area, items: wish.items, on: wish.on, ...(reader && { account: reader.id }) })
      notify(wishNotice(wish, reader, counts))   // not awaited: the reader does not wait for Feishu
      send(req, res, 200, { ok: true })
    },
    async 'GET /requests'(req, res) {
      const reader = await requester(req)
      send(req, res, 200, { requests: await requests.list(reader.id) })
    },
    async 'POST /requests'(req, res) {
      const reader = await requester(req)
      const answer = await requests.create(reader.id, reader.email, cleanRequest(await readJson(req)))
      if (!answer.duplicate) {
        event(req, 'request', { account: reader.id, id: answer.request.id, kind: answer.request.kind })
        notify(requestNotice('new', answer.request, reader))   // not awaited: the reader does not wait for Feishu
      }
      send(req, res, 200, { request: answer.request, ...(answer.duplicate && { duplicate: true }) })
    },
    async 'POST /requests/update'(req, res) {
      const reader = await requester(req)
      const body = await readJson(req)
      const answer = await requests.edit(reader.id, String(body.id || ''), cleanRequest(body))
      event(req, 'request_update', { account: reader.id, id: answer.request.id })
      notify(requestNotice('changed', answer.request, reader))
      send(req, res, 200, { request: answer.request })
    },
    async 'POST /requests/withdraw'(req, res) {
      const reader = await requester(req)
      const id = String((await readJson(req)).id || '')
      const gone = (await requests.list(reader.id)).find(r => r.id === id)
      await requests.edit(reader.id, id, null)
      event(req, 'request_withdraw', { account: reader.id, id })
      notify(requestNotice('withdrawn', gone, reader))
      send(req, res, 200, { ok: true })
    },
    // Asked by every visitor of the home page, so the login service is asked at most once in ten minutes.
    async 'GET /count'(req, res) {
      if (!counted || now() - counted.at > 600_000) counted = { at: now(), accounts: await users.count() }
      send(req, res, 200, { accounts: counted.accounts }, { 'Cache-Control': 'public, max-age=300' })
    },
    // Accounts suspended in the login service, each as the SHA-256 of its id (auth.mjs's accountMark). A session
    // cookie is checked by its signature alone wherever the files are, so that side reads this list and refuses these.
    async 'GET /ended'(req, res) {
      need()
      if (!ended || now() - ended.at > 60_000) {
        ended = { at: now(), accounts: (await users.all()).filter(user => user.isSuspended).map(user => createHash('sha256').update(String(user.id)).digest('hex')).sort() }
      }
      send(req, res, 200, { at: new Date(ended.at).toISOString(), accounts: ended.accounts }, { 'Cache-Control': 'public, max-age=60' })
    },
    // The reader summary for the admin dashboard (12-30). The dashboard's server asks for it with the dashboard key
    // and passes it on to the page without keeping it; a platform address signed in on the site may read it too.
    async 'GET /admin/readers'(req, res) {
      need()
      const who = await dashboardCaller(req)
      if (!summarized || now() - summarized.at > 60_000) summarized = { at: now(), body: readerSummary(await users.all(), await requests.all(), now()) }
      event(req, 'admin_readers', { account: who })
      send(req, res, 200, summarized.body)
    },
    // Sign-in numbers and this server's load, for the dashboard's operations page (12-30).
    async 'GET /admin/stats'(req, res) {
      await dashboardCaller(req)
      const memory = process.memoryUsage()
      send(req, res, 200, {
        at: new Date(now()).toISOString(), mail: stats.view(),
        limits: { per_email_minute: 1, per_email_hour: 5, per_address_hour: config.codesPerAddressHour, requests_per_minute: config.requestsPerMinute, mails_per_day: config.mailsPerDay,
          password_per_address: config.passwordPerAddress, send_concurrency: sending.size, send_wait: Math.round(sendWait / 1000) },
        sending: { running: sending.running, waiting: sending.waiting },
        reasons: LIMIT_REASONS,
        server: { load: os.loadavg().map(n => Math.round(n * 100) / 100), cpus: os.availableParallelism?.() || os.cpus().length,
          mem_total: os.totalmem(), mem_free: os.freemem(), rss: memory.rss, uptime: Math.round((now() - started) / 1000), host_uptime: Math.round(os.uptime()) },
        errors: { recent: innerErrors('all', 0).n, window: INNER_ERRORS_WINDOW / 60_000 }, disposable_list: disposableListProblem() ? 'off' : 'on',
      })
    },
    // An alert from the dashboard's server, which has no Feishu bot of its own: only the kinds listed, worded here.
    async 'POST /admin/alert'(req, res) {
      if (await dashboardCaller(req) !== 'dashboard') throw new AccountError(403, 'bad_key')
      const body = await readJson(req)
      const kind = String(body.kind || '')
      if (!kind.startsWith('gz_') || !Object.hasOwn(ALERT_KINDS, kind)) throw new AccountError(400, 'alert_invalid')
      const value = Number(body.value), limit = body.limit === undefined ? undefined : Number(body.limit), window = body.window === undefined ? undefined : Number(body.window)
      if (!Number.isFinite(value) || [limit, window].some(n => n !== undefined && !Number.isFinite(n))) throw new AccountError(400, 'alert_invalid')
      send(req, res, 200, { ok: true, sent: alert(kind, { value, limit, window }) })
    },
    async 'GET /requests/live'(req, res) { send(req, res, 200, { items: await requests.live() }, { 'Cache-Control': 'public, max-age=300' }) },
    async 'POST /logout'(req, res) {
      const claims = await checked(cookieOf(req), SESSION_AUDIENCE)
      if (claims?.sub) event(req, 'logout', { account: claims.sub })
      send(req, res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) })
    },
    async 'GET /keys'(req, res) { send(req, res, 200, key.jwks, { 'Cache-Control': 'public, max-age=3600' }) },
  }

  async function handle(req, res) {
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
      if (busy.n > config.requestsPerMinute) {
        // Logged and counted once a minute for a caller, not once for each of a flood of calls.
        if (busy.n === config.requestsPerMinute + 1) { stats.limited('requests_minute'); event(req, 'limited', { reason: 'requests_minute', path: pathname.slice(base.length).slice(0, 40) }) }
        throw tooMany(busy.wait)
      }
      const route = routes[req.method + ' ' + pathname.slice(base.length)]
      if (!route) throw new AccountError(404, 'not_found')
      await route(req, res)
    } catch (error) {
      if (res.headersSent) return res.end()
      if (error instanceof AccountError) return send(req, res, error.status, { error: error.error, ...error.extra }, error.extra.retry_in ? { 'Retry-After': String(error.extra.retry_in) } : {})
      // What went wrong inside (the login service's answer may quote settings) stays in the log.
      console.error('account request failed: ' + (error?.stack || error))
      // Several in a few minutes is the service, not one reader: tell us (12-31's package without its list would have shown here).
      const failing = innerErrors('all').n
      if (failing >= INNER_ERRORS_ALERT) alert('account_errors', { value: failing, window: INNER_ERRORS_WINDOW / 60_000 })
      send(req, res, 502, { error: 'unavailable' })
    }
  }
  handle.flush = () => stats.flush()   // the day's count written before a stop
  // Reads what Logto's own sign-in page mailed today into the day's count; listen() calls it every few minutes.
  handle.readLogtoPage = async () => {
    if (!users?.pageCodesSince) return null
    const at = now(), d = new Date(at)
    try { const n = await users.pageCodesSince(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); stats.logtoPage(n); return n } catch (error) {
      stats.logtoPage(null)
      console.error('login service log could not be read: ' + (error?.message || error))
      return null
    }
  }
  return handle
}

/** `node account.mjs --port 8734`: listens until the process is told to stop. */
export async function listen({ port = '8734', host = '127.0.0.1' } = {}, env = process.env) {
  const config = accountConfig(env)
  if (!config.stateDir) throw new Error('FPR_ACCOUNT_STATE_DIR is required (the key that signs sessions is kept there)')
  config.stateDir = resolve(config.stateDir)
  config.requestsFile = resolve(config.requestsFile || join(config.stateDir, 'requests.json'))
  const app = createAccountApp(config, { key: await sessionKey(config.stateDir) })
  const server = http.createServer(app)
  server.requestTimeout = 30_000
  server.headersTimeout = 15_000
  await new Promise((ok, fail) => server.once('error', fail).listen(Number(port), host, ok))
  console.error('site sign-in: http://' + host + ':' + server.address().port + '  (public address ' + config.url + ', sign-in ' + (config.management ? 'on' : 'off: no management app set') + ')')
  app.readLogtoPage()
  setInterval(() => app.readLogtoPage(), 5 * 60_000).unref()
  const stop = () => { server.close(() => app.flush().finally(() => process.exit(0))); server.closeIdleConnections?.() }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  return { listening: true, server }
}

if (isEntry(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({ options: { port: { type: 'string' }, host: { type: 'string' } }, allowPositionals: true })
    // `node agent/account.mjs feishu-test`: one test message to the Feishu group, to check the bot's address.
    if (positionals[0] === 'feishu-test') {
      const url = String(process.env.FPR_ACCOUNT_FEISHU_WEBHOOK || '').trim()
      if (!url) throw new Error('FPR_ACCOUNT_FEISHU_WEBHOOK is not set')
      const sent = await feishuNotifier({ url, secret: String(process.env.FPR_ACCOUNT_FEISHU_SECRET || '').trim() })('测试：AI+金融开放平台的读者意见会发到这个群。')
      console.log(sent ? 'sent' : 'not sent')
      if (!sent) process.exitCode = 1
    } else await listen(values)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
