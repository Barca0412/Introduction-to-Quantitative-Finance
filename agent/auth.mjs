// Who is calling the hosted endpoint: an account signed in through the login service, by the
// OAuth access token Logto gave the AI client. There are no personal keys to copy and paste
// (decided 12-25): the client signs in by itself.
//
// Three modes, set by the administrator (FPR_AUTH_MODE):
//   off       nothing changes: no sign-in, no account in the usage log (the default);
//   optional  a token, when sent, is checked and the call is kept under the account;
//             a call without one is answered as before;
//   required  a call without a token gets 401 and a note on how to sign in.
// A token that is sent but wrong is refused in every mode but off, so a client
// with an expired token learns to renew it.
//
// What is kept here, on the endpoint's own server, under the state directory:
//   entitlements.json  what each account may use: plan, until, calls per month, seats.
//                      Nobody has one yet: everyone is on the free plan. The billing
//                      service will write this file; the endpoint only reads it;
//   profiles.json      e-mail, role and affiliation of accounts that called, looked up once
//                      from the login service, for the administrator's dashboard.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { SITE as OFFICIAL } from '../scripts/site/public_data.mjs'

// The address the endpoint is reached at. The official site unless FPR_PUBLIC_URL says otherwise,
// for a test server on its own host name: the protected-resource metadata, the audiences a token
// must carry and the sign-in notes all follow it, since a client checks that the resource it is
// told about is the server it connected to. Record links in answers keep pointing at the official site.
export const SITE = String(process.env.FPR_PUBLIC_URL || OFFICIAL).replace(/\/$/, '')

export const MODES = ['off', 'optional', 'required']
// The same two names account.mjs uses when it signs a session (a test keeps them equal).
export const SESSION_COOKIE = 'iqf_session'
export const SESSION_AUDIENCE = 'iqf-site'
const RESOURCES = ['/mcp', '/mcp/private', '/api/v1']

/** The settings, from the environment the service starts with. */
export function authConfig(env = process.env) {
  const mode = env.FPR_AUTH_MODE || 'off'
  if (!MODES.includes(mode)) throw new Error('FPR_AUTH_MODE must be one of ' + MODES.join(', '))
  const issuer = (env.FPR_AUTH_ISSUER || '').replace(/\/$/, '')
  if (mode !== 'off' && !issuer) throw new Error('FPR_AUTH_ISSUER is required when FPR_AUTH_MODE is ' + mode + ' (e.g. https://auth.hfthnu.com/oidc)')
  return {
    mode, issuer,
    jwks: env.FPR_AUTH_JWKS || (issuer && issuer + '/jwks'),
    stateDir: env.FPR_STATE_DIR || '',
    // The website's own sign-in (account.mjs) keeps a signed session in a cookie. With its public
    // key and its address set here, a reader signed in on the site can see their points balance.
    // FPR_SESSION_ENDED is the account service's list of accounts whose sessions have ended
    // (.../account/api/ended). Without it a suspended account's cookie is good until it expires.
    session: env.FPR_SESSION_JWKS && env.FPR_SESSION_ISSUER ? { jwks: env.FPR_SESSION_JWKS, issuer: String(env.FPR_SESSION_ISSUER).replace(/\/$/, ''), ...(env.FPR_SESSION_ENDED && { ended: env.FPR_SESSION_ENDED }) } : null,
    // Asking the login service for an account's e-mail needs a machine-to-machine app of its own.
    management: env.FPR_LOGTO_M2M_ID && env.FPR_LOGTO_M2M_SECRET ? {
      endpoint: (env.FPR_LOGTO_ENDPOINT || issuer.replace(/\/oidc$/, '')).replace(/\/$/, ''),
      id: env.FPR_LOGTO_M2M_ID, secret: env.FPR_LOGTO_M2M_SECRET,
      resource: env.FPR_LOGTO_M2M_RESOURCE || 'https://default.logto.app/api',
    } : null,
  }
}

/** The resource a request is for, as the protected-resource metadata names it. */
export function resourceOf(pathname) {
  const path = pathname.replace(/\/$/, '') || '/mcp'
  const hit = RESOURCES.find(r => path === r || (r === '/api/v1' && path.startsWith('/api/v1/')))
  return SITE + (hit || '/mcp')
}

/**
 * The scopes a client should ask for. Without this list Codex asks for every
 * scope the sign-in service advertises (phone, address, personal access
 * tokens...) and the sign-in service refuses with invalid_scope.
 */
export const SCOPES = ['openid', 'offline_access']

/** RFC 9728 metadata: where to sign in for this resource. */
export function protectedResource(config, pathname) {
  const suffix = pathname.slice('/.well-known/oauth-protected-resource'.length) || '/mcp'
  return {
    resource: resourceOf(suffix),
    authorization_servers: [config.issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: SCOPES,
    resource_name: 'AI + Finance Open Platform (quant.hfthnu.com)',
    resource_documentation: SITE + '/agent/',
  }
}

export const metadataUrl = pathname => SITE + '/.well-known/oauth-protected-resource' + new URL(resourceOf(pathname)).pathname

const audiences = () => RESOURCES.flatMap(r => [SITE + r, SITE + r + '/'])

/** A small JSON file kept whole: read when it changes, written by renaming a finished copy. */
export function jsonFile(dir, name, empty) {
  const path = dir && join(dir, name)
  let cached = empty(), mtime = -1, checked = 0
  return {
    async read() {
      if (!path) return cached
      if (Date.now() - checked < 2000) return cached
      checked = Date.now()
      const info = await stat(path).catch(() => null)
      if (!info) { cached = empty(); mtime = -1; return cached }
      if (info.mtimeMs !== mtime) { cached = JSON.parse(await readFile(path, 'utf8')); mtime = info.mtimeMs }
      return cached
    },
    async write(value) {
      const before = cached
      cached = value
      if (!path) return
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await writeFile(path + '.new', JSON.stringify(value, null, 1) + '\n', { mode: 0o600 })
        await rename(path + '.new', path)
      } catch (error) {
        // What could not be written is not what the file says: go back to what it does say.
        if (cached === value) cached = before
        throw error
      }
      mtime = (await stat(path)).mtimeMs; checked = Date.now()
    },
  }
}

/** How an account is named in the list of ended sessions: not by its id. */
export const accountMark = id => createHash('sha256').update(String(id)).digest('hex')

/**
 * The accounts whose sessions have ended (suspended in the login service), asked of the account
 * service every five minutes. When it cannot be reached the last list stands, also across a
 * restart (kept in the state directory). With no list at all there is no telling, and `has`
 * throws: whoever asked must refuse, not let the account through.
 */
export function endedSessions(url, { fetch: get = fetch, now = () => Date.now(), dir = '', every = 300_000, retry = 30_000, log = console.error } = {}) {
  const kept = jsonFile(dir, 'session-ended.json', () => null)
  let marks = null, next = 0, pending = null, loaded = false
  const usable = list => Array.isArray(list) && list.every(mark => typeof mark === 'string' && /^[0-9a-f]{64}$/.test(mark))
  async function refresh() {
    try {
      const response = await get(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(1500) })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const body = await response.json()
      if (!usable(body?.accounts)) throw new Error('not a list of accounts')
      marks = new Set(body.accounts)
      next = now() + every
      await kept.write({ accounts: body.accounts }).catch(error => log('ended sessions: could not keep the list: ' + error.message))
    } catch (error) {
      next = now() + retry
      throw new Error('the list of ended sessions could not be read from ' + url + ': ' + error.message)
    }
  }
  return {
    async has(account) {
      if (!loaded) {
        loaded = true
        const saved = await kept.read().catch(() => null)
        if (usable(saved?.accounts)) marks = new Set(saved.accounts)
      }
      if (now() >= next) {
        pending ||= refresh().finally(() => { pending = null })
        if (marks) pending.catch(error => log('ended sessions: ' + error.message + ' (the last list stands)'))
        else await pending
      }
      if (!marks) throw new Error('the list of ended sessions has not been read yet')
      return marks.has(accountMark(account))
    },
  }
}

export class AuthError extends Error {
  constructor(status, text, { error, description } = {}) { super(text); this.status = status; this.error = error; this.description = description }
}

/**
 * The checks. By default a Logto access token is checked against the login service's
 * published keys (`keySet` replaces them in tests): signature, issuer, audience, expiry.
 */
export function createAuth(config, { verify, keySet, sessionKeySet, fetch: get = fetch, now = () => Date.now() } = {}) {
  const sessionKeys = sessionKeySet || (config.session ? createRemoteJWKSet(new URL(config.session.jwks), { cooldownDuration: 30_000, cacheMaxAge: 6 * 3600_000 }) : null)
  const ended = config.session?.ended ? endedSessions(config.session.ended, { fetch: get, now, dir: config.stateDir }) : null

  /**
   * The account signed in on the website, from its session cookie, or null. Only for what a
   * reader may see about their own account: tools are called with an AI client's token.
   */
  async function session(req) {
    if (!sessionKeys || !config.session) return null
    const token = String(req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(SESSION_COOKIE + '='))?.slice(SESSION_COOKIE.length + 1)
    if (!token) return null
    let reader
    try {
      const { payload } = await jwtVerify(token, sessionKeys, { issuer: config.session.issuer, audience: SESSION_AUDIENCE, clockTolerance: 30 })
      // Both go into response headers for the web server (see /check), so only plain, short values pass.
      if (typeof payload.sub !== 'string' || !/^[\w.:=@|+-]{1,128}$/.test(payload.sub)) return null
      const email = typeof payload.email === 'string' && /^[\x21-\x7e]{3,128}$/.test(payload.email) ? payload.email : undefined
      reader = { account: payload.sub, cred: 'session', ...(email && { email }) }
    } catch { return null }
    // A good signature is not enough once the account has been suspended. This throws when the
    // list cannot be had at all: the caller then answers with an error, and nginx refuses the file.
    if (ended && await ended.has(reader.account)) return null
    return reader
  }

  const entitlements = jsonFile(config.stateDir, 'entitlements.json', () => ({ accounts: {} }))
  const profiles = jsonFile(config.stateDir, 'profiles.json', () => ({ accounts: {} }))
  const jwks = keySet || (config.mode !== 'off' && !verify ? createRemoteJWKSet(new URL(config.jwks), { cooldownDuration: 30_000, cacheMaxAge: 6 * 3600_000 }) : null)
  const check = verify || (token => jwtVerify(token, jwks, { issuer: config.issuer, audience: audiences(), clockTolerance: 30 }).then(r => r.payload))
  let writing = Promise.resolve()
  const serial = job => (writing = writing.then(job, job))

  /** The account behind a request, or null when none was sent. Throws AuthError when one was sent and is wrong. */
  async function identify(req) {
    if (config.mode === 'off') return null
    const header = String(req.headers.authorization || '')
    if (!header) return null
    const match = /^Bearer\s+(\S+)$/i.exec(header)
    if (!match) throw new AuthError(401, 'Send the token as "Authorization: Bearer <token>"', { error: 'invalid_request' })
    const token = match[1]
    let claims
    try { claims = await check(token) } catch (error) {
      throw new AuthError(401, 'The sign-in has expired or is not for this site. Sign in again.', { error: 'invalid_token', description: /exp/i.test(error.code || error.message) ? 'token expired' : 'token rejected' })
    }
    if (!claims.sub) throw new AuthError(401, 'The token names no account', { error: 'invalid_token' })
    return { account: claims.sub, cred: 'oauth', client_id: typeof claims.client_id === 'string' ? claims.client_id.slice(0, 200) : undefined,
      ...(typeof claims.email === 'string' && { email: claims.email }) }
  }

  /** What an account may use. Without an entry: the free plan. */
  async function entitlementOf(account) {
    const entry = account && (await entitlements.read()).accounts?.[account]
    const active = entry && (!entry.until || entry.until >= new Date(now()).toISOString().slice(0, 10))
    return active ? { plan: entry.plan || 'free', until: entry.until || null, calls_per_month: entry.calls_per_month ?? null, seats: entry.seats ?? null, org: entry.org ?? null }
      : { plan: 'free', until: null, calls_per_month: null, seats: null, org: null }
  }

  // ---- profiles for the dashboard: looked up once per account, quietly; a failure only leaves the row empty
  let management = null
  async function managementToken() {
    if (management && management.expires > now() + 60_000) return management.token
    const m = config.management
    const response = await get(m.endpoint + '/oidc/token', { method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(m.id + ':' + m.secret).toString('base64') },
      body: new URLSearchParams({ grant_type: 'client_credentials', resource: m.resource, scope: 'all' }) })
    if (!response.ok) throw new Error('login service token: HTTP ' + response.status)
    const body = await response.json()
    management = { token: body.access_token, expires: now() + (body.expires_in || 600) * 1000 }
    return management.token
  }
  const pending = new Set()
  function remember(who) {
    if (!who?.account || pending.has(who.account)) return
    pending.add(who.account)
    serial(async () => {
      const data = await profiles.read()
      const known = data.accounts?.[who.account]
      if (known && (known.email || !config.management)) return
      const profile = { first_seen: known?.first_seen || new Date(now()).toISOString(), email: who.email || null, role: null, affiliation: null }
      if (config.management && !profile.email) {
        try {
          const token = await managementToken()
          const response = await get(config.management.endpoint + '/api/users/' + encodeURIComponent(who.account), { headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(10_000) })
          if (response.ok) {
            const user = await response.json()
            profile.email = user.primaryEmail || null
            profile.role = clip(user.customData?.role ?? user.profile?.role)
            profile.affiliation = clip(user.customData?.affiliation ?? user.customData?.organization)
          }
        } catch (error) { console.error('profile lookup: ' + error.message) }
      }
      await profiles.write({ accounts: { ...data.accounts, [who.account]: profile } })
    }).finally(() => pending.delete(who.account))
  }

  return {
    mode: config.mode, config, identify, session, entitlementOf, remember,
    profiles: () => profiles.read(), entitlements: () => entitlements.read(), flush: () => writing,
  }
}

const clip = value => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : null)

/** The WWW-Authenticate header for a 401 (RFC 6750 and the MCP authorization spec). */
export function challenge(pathname, error) {
  return 'Bearer resource_metadata="' + metadataUrl(pathname) + '", scope="' + SCOPES.join(' ') + '"'
    + (error?.error ? ', error="' + error.error + '"' : '')
    + (error?.description ? ', error_description="' + error.description + '"' : '')
}

/** What a caller without a sign-in is told, in both languages. */
export function signInNote() {
  return {
    error: 'Sign-in required',
    message: 'This service now asks you to sign in. MCP clients that support sign-in (Claude, Claude Code, Codex, Cursor and others) open the sign-in page by themselves: reconnect, sign in with your e-mail, approve, and you are back. Clients that cannot open a sign-in page cannot connect for now.',
    message_zh: '这个服务现在需要登录。支持登录的 MCP 客户端（Claude、Claude Code、Codex、Cursor 等）会自动打开登录页：重新连接，用邮箱验证码登录并同意授权即可。不会弹登录页的客户端暂时连不上。',
    docs: SITE + '/agent/',
  }
}
