// The reader's account in the browser.
//
// Three modes, fixed when the site is built:
//   live  VITE_ACCOUNT=live: the account service at /api/account/ (scripts/site/account) signs readers in
//         with an e-mailed code; the session is an HttpOnly cookie this script never sees.
//   demo  the local dev server on this machine without VITE_ACCOUNT: a demo reader in this tab only,
//         code 123456, nothing is mailed (the review of the login screens, 12-27).
//   off   any other build (the backup site, a build without the flag): no login anywhere, every page
//         reads as it did before accounts. Also what a live page falls back to when the account service
//         cannot be reached, so a broken service never locks readers out of the text.
import { computed, nextTick, reactive } from 'vue'

const local = import.meta.env.DEV && typeof window !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
const flag = import.meta.env.VITE_ACCOUNT
export const accountMode = flag === 'live' ? 'live' : flag === 'off' ? 'off' : local ? 'demo' : 'off'
export const previewEnabled = accountMode === 'demo'
export const accountEnabled = accountMode !== 'off'
export const auth = reactive({ user: null, ready: false, dialog: null, covers: 0, cuts: 0, unavailable: false, saving: 0, error: '' })
// Whether the page may show what readers see after signing in. With accounts off (or out of reach) that is
// everyone, as before accounts; `hasAccount` is for what needs a real account (menu, reading list, settings).
export const signedIn = computed(() => !accountEnabled || auth.unavailable || Boolean(auth.user))
export const hasAccount = computed(() => Boolean(auth.user))

const API = (import.meta.env.BASE_URL || '/').replace(/\/$/, '') + '/api/account'
async function api(path, body) {
  const response = await fetch(API + path, {
    method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data = {}
  try { data = await response.json() } catch { /* empty answer */ }
  return { status: response.status, ...data }
}

// ---- demo mode: this tab only ----
const memory = new Map()
const prefix = 'iqf-local-ui:'
export function previewRead(key) {
  if (!previewEnabled) return null
  try { return JSON.parse(sessionStorage.getItem(prefix + key)) ?? memory.get(key) } catch { return memory.get(key) }
}
export function previewWrite(key, value) {
  if (!previewEnabled) return
  memory.set(key, value)
  try { sessionStorage.setItem(prefix + key, JSON.stringify(value)) } catch { /* in-memory fallback */ }
}
export function findDemoUser(email) {
  const address = email.toLowerCase()
  return previewRead('reader:' + address) || (address === 'reader@example.com'
    ? { email: address, name: 'Reader', role: 'faculty', org: '示例研究院' } : null)
}

// ---- other tabs of the same reader follow sign-in, sign-out and changes ----
const channel = typeof BroadcastChannel !== 'undefined' && accountMode === 'live' ? new BroadcastChannel('iqf-account') : null
function tell() { try { channel?.postMessage('changed') } catch { /* closed */ } }
channel?.addEventListener('message', () => { refresh() })

let loading = null
async function refresh() {
  try {
    const answer = await api('/me')
    if (answer.status !== 200) throw new Error('HTTP ' + answer.status)
    auth.user = answer.user || null
    auth.unavailable = false
  } catch {
    // The account service is out of reach: read as without accounts rather than lock the page.
    auth.user = null
    auth.unavailable = true
  }
  auth.ready = true
}
export function loadAuth() {
  if (typeof window === 'undefined' || auth.ready || loading) return loading
  if (accountMode === 'live') return (loading = refresh())
  auth.user = previewRead('current') || null
  auth.ready = true
}

// ---- the three steps of the login form (live mode); demo mode answers in LoginForm itself ----
const ERRORS = { 'too-many': 'tooMany', 'wrong-code': 'wrongCode', 'bad-email': 'badEmail', 'bad-code': 'wrongCode',
  expired: 'ticketExpired', required: 'required', suspended: 'suspended' }
const failed = (answer) => ({ ok: false, error: ERRORS[answer.error] || 'serviceDown' })
export async function sendCode(email) {
  try {
    const answer = await api('/code', { email })
    return answer.ok ? { ok: true } : failed(answer)
  } catch { return { ok: false, error: 'serviceDown' } }
}
export async function verifyCode(email, code) {
  try {
    const answer = await api('/verify', { email, code })
    if (!answer.ok) return failed(answer)
    return answer.needs_profile ? { ok: true, ticket: answer.ticket } : { ok: true, user: answer.user }
  } catch { return { ok: false, error: 'serviceDown' } }
}
export async function register(ticket, role, org) {
  try {
    const answer = await api('/register', { ticket, role, org, agree: true })
    return answer.ok ? { ok: true, user: answer.user } : failed(answer)
  } catch { return { ok: false, error: 'serviceDown' } }
}

export function openLogin(reason = 'default', vars = {}) {
  if (!accountEnabled || auth.unavailable || hasAccount.value || auth.dialog) return
  auth.dialog = { mode: reason === 'auto' ? 'auto' : 'login', reason, vars }
}
// Content prompts use the compact form. Only an explicit action on the same page
// can resume after verification. Dismissal discards the action.
export function requireLogin(reason, action) {
  if (signedIn.value) { action?.(); return }
  if (auth.dialog) return
  auth.dialog = { mode: 'prompt', reason, action, path: location.pathname }
}

export function entryPrompt(path) {
  if (/^\/(?:en\/)?news\/item\/[^/]+/.test(path)) return 'news'
  if (/^\/(?:en\/)?(?:tutorials(?:\/|$)|resources\/method-)/.test(path)) return 'tutorial'
}

export function openPhone() {
  if (previewEnabled && hasAccount.value) auth.dialog = { mode: 'phone' }
}
export function openAccount(section = 'profile') {
  if (!accountEnabled) return
  if (!hasAccount.value && section === 'weekly') { requireLogin('weekly'); return }
  if (!hasAccount.value) { openLogin(section); return }
  // 设置都在个人主页的左栏里（Claude 12-28），不再弹窗。
  auth.dialog = null
  const lang = location.pathname.match(/^\/(en)(?=\/|$)/)?.[0] || ''
  const target = `${lang}/account/`
  const hash = section === 'overview' ? '' : '#' + section
  if (location.pathname.replace(/index\.html$/, '') === target) {
    history.replaceState(history.state, '', target + hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else location.assign(target + hash)
}
export function closeLogin() {
  if (auth.dialog?.mode === 'auto' && !auth.user) window.dispatchEvent(new Event('iqf:dismiss-auto'))
  auth.dialog = null
}
/** Signed in: `fields` is the reader the account service answered with (live), or the demo reader. */
export function signIn(fields) {
  if (!accountEnabled) return
  const { reason: intent, action, path } = auth.dialog || {}
  if (previewEnabled) {
    const previous = auth.user?.email === fields.email || !fields.email ? auth.user : null
    auth.user = { ...(previous || {}), ...fields }
    if (!auth.user.name) auth.user.name = auth.user.email.split('@')[0]
    previewWrite('current', auth.user)
    previewWrite('reader:' + auth.user.email.toLowerCase(), auth.user)
  } else {
    auth.user = fields
    tell()
  }
  auth.dialog = null
  if (action) nextTick(() => {
    if (signedIn.value && location.pathname === path) action()
  })
  if (intent === 'weekly') openAccount('weekly')
}

// Changes from the personal page, one at a time, in order. The page shows them at once; the answer of
// the last one is what the account holds.
let queue = Promise.resolve()
export function updateReader(fields) {
  if (!accountEnabled || !auth.user) return Promise.resolve(false)
  const { email } = auth.user
  Object.assign(auth.user, { ...fields, email })
  if (previewEnabled) {
    previewWrite('current', auth.user)
    previewWrite('reader:' + email.toLowerCase(), auth.user)
    return Promise.resolve(true)
  }
  const page = location.pathname.startsWith('/en/') ? 'en' : 'zh'
  auth.saving++
  const job = queue.then(async () => {
    try {
      const answer = await api('/me', { ...fields, page })
      if (answer.ok && answer.user && auth.user?.email === email) {
        if (auth.saving === 1) auth.user = answer.user  // nothing else waiting: take the account as stored
        auth.error = ''
        tell()
        return true
      }
      auth.error = answer.status === 401 ? 'signedOut' : 'saveFailed'
    } catch { auth.error = 'saveFailed' }
    await refresh()  // show what the account really holds
    return false
  }).finally(() => { auth.saving-- })
  queue = job.catch(() => {})
  return job
}
export async function signOut() {
  auth.dialog = null
  if (previewEnabled) previewWrite('current', null)
  if (accountMode === 'live') {
    try { await api('/logout', {}) } catch { /* the cookie stays until it expires; the page forgets it now */ }
    tell()
  }
  auth.user = null
}
