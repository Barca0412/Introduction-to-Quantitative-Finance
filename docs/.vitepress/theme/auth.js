// The reader's account in the browser.
//
// Three modes, fixed when the site is built:
//   live  VITE_ACCOUNT=live: the account service at /account/api/ (agent/account.mjs, on the login service's
//         server, reached through this site's own address) signs readers in with an e-mailed code; the session
//         is an HttpOnly cookie this script never sees. The weekly digest is the subscription service's, at
//         /api/subscribe/account, which nginx lets through with the signed-in reader's address.
//   demo  the local dev server on this machine without VITE_ACCOUNT: a demo reader in this tab only,
//         code 123456, nothing is mailed (the review of the login screens, 12-27).
//   off   any other build (the backup site, a build without the flag): no login anywhere, every page
//         reads as it did before accounts. Also what a live page falls back to when the account service
//         cannot be reached, so a broken service never locks readers out of the text.
import { currentFeeds } from './components/auth/preferences.mjs'
import { track, trackOnce, identify } from './analytics.js'
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { afterHydration } from './hydrationGate.js'

const local = import.meta.env.DEV && typeof window !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
const flag = import.meta.env.VITE_ACCOUNT
export const accountMode = flag === 'live' ? 'live' : flag === 'off' ? 'off' : local ? 'demo' : 'off'
export const previewEnabled = accountMode === 'demo'
export const accountEnabled = accountMode !== 'off'
export const auth = reactive({ user: null, ready: false, dialog: null, covers: 0, cuts: 0, unavailable: false, saving: 0, error: '', onboarding: null, resume: null, requests: false })
// Whether the page may show what readers see after signing in. With accounts off (or out of reach) that is
// everyone, as before accounts; `hasAccount` is for what needs a real account (menu, reading list, settings).
// A signed-in reader's visits are tied to the account id in Umami (analytics.js identify), 12-30.
watch(() => auth.user?.id, (id) => { if (id && accountMode === 'live') identify(id) })
export const signedIn = computed(() => !accountEnabled || auth.unavailable || Boolean(auth.user))
export const hasAccount = computed(() => Boolean(auth.user))
// 「没登录、要挡住」，给页面组件的模板用（12-30）。页面先由服务器按「还不知道谁登录了」写成 HTML；
// 全景图这类页面组件是异步加载的，接管得比别的组件晚，「谁登录了」的请求可能先回来。接管那一刻若已按
// 「没登录」算，模板里的属性（inert、href）就和 HTML 对不上，生产版的 Vue 不补属性，之后值不再变也不会改：
// 图上不带 inert、论文小方块还带着链接，没登录也能直接点进论文页；结构对不上时控制台还会报
// 「Hydration completed but contains mismatches」。所以组件挂载前一律按服务器的状态（未锁）算，挂载后再用真实状态。
// 只能在组件的 setup 里调用。
export function useLoginLocked() {
  const mounted = ref(false)
  onMounted(() => { mounted.value = true })
  return computed(() => mounted.value && auth.ready && !signedIn.value)
}
// The two pages asked once after the first sign-in (Onboarding.vue, 12-29). An account whose settings hold no
// `purposes` has not been asked; so has one with no role, since sign-up no longer asks for it.
// Settings that could not be read are not "not asked".
const notAsked = (user) => Boolean(user) && !user.settingsUnknown && (user.purposes === undefined || !user.role)
export const onboardingDue = computed(() => accountEnabled && notAsked(auth.user))
/** 'first' while the reader has not been asked, 'edit' when they reopened it from the personal page, else null. */
export const onboardingMode = computed(() => (onboardingDue.value ? 'first' : auth.onboarding === 'edit' && auth.user ? 'edit' : null))
export function editPurposes() { if (auth.user) auth.onboarding = 'edit' }
export function closeOnboarding() { auth.onboarding = null }
/**
 * The request form (RequestForm.vue), one for the whole site: signed out, the login form comes first.
 * `topic` says where the reader asked from: 'open' (the Open Source & Data page) words the form for
 * data, tools and code; anything else is the form about skills and methods.
 */
export function openRequests(topic = '') {
  if (!accountEnabled) return
  const show = () => { auth.requests = topic === 'open' ? 'open' : true; track('request-open', { from: topic === 'open' ? 'open' : 'skills' }) }
  if (hasAccount.value) { show(); return }
  if (auth.unavailable) return
  requireLogin('request', show)
}
export function closeRequests() { auth.requests = false }

const ROOT = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
const API = ROOT + '/account/api'
const WEEKLY = ROOT + '/api/subscribe/account'
export async function api(path, body, base = API) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data = {}
  try { data = await response.json() } catch { /* empty answer */ }
  return { status: response.status, ...data }
}

// A click on a wish button (the vote, the dots on the open-and-data page, the launch mail): the account service
// tells the feedback group with the running count (12-30). Never awaited by the page; a failure changes nothing.
export function sendWish(body) {
  if (!accountEnabled || previewEnabled || typeof window === 'undefined') return
  api('/wish', { ...body, path: location.pathname }).catch(() => {})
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
    ? { email: address, name: 'Reader', role: 'faculty', org: '示例研究院', purposes: [] }
    // A reader of the weekly digest from before accounts, to try what they see on their first sign-in.
    : address === 'subscriber@example.com'
      ? { email: address, name: 'Subscriber', role: 'industry', org: '示例资管', weekly: 'subscribed', subscribed: true, language: 'zh', topicsFrom: 'mail',
        topics: ['d:asset-pricing', 'd:trading', 'd:derivatives|t:pricing', 'd:fin-nlp|t:forecasting', 'd:macro-policy|t:forecasting', 'd:credit-banking|t:risk-assessment'] }
      : null)
}

// ---- other tabs of the same reader follow sign-in, sign-out and changes ----
// Browser only. Node has BroadcastChannel too, and an open one keeps the process alive: the site build
// rendered every page, printed "build complete" and then never exited (both deployments of 2026-12-29
// with sign-in on ran into the 60-minute limit this way).
const channel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' && accountMode === 'live' ? new BroadcastChannel('iqf-account') : null
function tell() { try { channel?.postMessage('changed') } catch { /* closed */ } }
channel?.addEventListener('message', () => { refresh() })

// The reader as the pages use it: the account (name, role, affiliation), the personal page's settings and
// the weekly digest, from their three places. A part that cannot be read is left empty, never guessed.
const LISTS = { topics: [], follows: { journals: [], events: [] }, reading: [], feeds: [], skills: [] }
async function fullUser(account) {
  const [settings, weekly] = await Promise.all([
    api('/settings').catch(() => ({})),
    api('', undefined, WEEKLY).catch(() => ({})),
  ])
  const site = settings.status === 200 && settings.settings ? settings.settings : {}
  const mail = weekly.status === 200 && weekly.ok ? weekly : null
  return {
    id: account.id, email: account.email, name: account.name || (account.email || '').split('@')[0],
    role: account.role || '', org: account.affiliation || '',
    ...LISTS, ...site, feeds: currentFeeds(site.feeds),
    // Topics chosen when subscribing, before there was an account, until the reader picks some here.
    topics: site.topics || (mail?.topics?.length ? mail.topics : []),
    topicsFrom: site.topics ? 'site' : mail?.topics?.length ? 'mail' : '',
    language: mail?.lang || site.language || 'zh',
    weekly: mail ? mail.weekly : 'unknown',
    subscribed: Boolean(mail?.subscribed),
    // Asked, on the "待上线" countdown, for one mail when the new Agent connection opens (SkillsSoon.vue).
    launchNotify: Boolean(mail?.launch_notify),
    settingsUnknown: settings.status !== 200,
  }
}

let loading = null
async function refresh() {
  let user = null, unavailable = false
  try {
    const answer = await api('/me')
    if (answer.status !== 200) throw new Error('HTTP ' + answer.status)
    user = answer.user ? await fullUser(answer.user) : null
  } catch {
    // The account service is out of reach: read as without accounts rather than lock the page.
    user = null
    unavailable = true
  }
  // 第一次放出登录状态前，等后加载的组件接管完（hydrationGate.js，1-1）
  if (!auth.ready) await afterHydration()
  auth.user = user
  auth.unavailable = unavailable
  auth.ready = true
}
export function loadAuth() {
  if (typeof window === 'undefined' || auth.ready || loading) return loading
  if (accountMode === 'live') return (loading = refresh())
  // 演示模式同样等后加载的组件接管完再放出（hydrationGate.js）
  return (loading = afterHydration().then(() => {
    auth.user = previewRead('current') || null
    auth.ready = true
  }))
}

// ---- the three steps of the login form (live mode); demo mode answers in LoginForm itself ----
// The account service's error codes (agent/account.mjs) as the words of auth.mjs.
const ERRORS = { password_wrong: 'wrongPassword', password_weak: 'weakPassword', too_many: 'tooMany', code_wrong: 'wrongCode', code_expired: 'wrongCode', email_invalid: 'badEmail', email_rejected: 'emailRejected', email_disposable: 'emailDisposable', mail_full: 'mailFull', mail_down: 'mailDown', mail_busy: 'mailBusy',
  ticket_invalid: 'ticketExpired', terms_required: 'required', profile_invalid: 'required', suspended: 'suspended', signed_out: 'signedOut',
  request_daily: 'requestDaily', request_open: 'requestOpen', request_locked: 'requestLocked', request_missing: 'requestLocked', request_invalid: 'requestInvalid' }
export const failed = (answer) => ({ ok: false, error: ERRORS[answer.error] || 'serviceDown' })
// Umami events of the sign-in (12-30), for the admin dashboard's funnel: which step a reader reached,
// never the address, the code or anything typed. login-error says which step failed and the kind of error.
const why = () => ({ why: auth.dialog?.reason || (auth.covers ? 'wall' : 'page') })
function stepFailed(step, result) { if (!result.ok) track('login-error', { step, error: result.error }); return result }
export async function sendCode(email) {
  try {
    const answer = await api('/code', { email })
    if (answer.ok) track('login-code', why())
    return stepFailed('code', answer.ok ? { ok: true } : failed(answer))
  } catch { return stepFailed('code', { ok: false, error: 'serviceDown' }) }
}
export async function verifyCode(email, code) {
  try {
    const answer = await api('/verify', { email, code })
    if (answer.status !== 200) return stepFailed('verify', failed(answer))
    track('login-verified', { who: answer.signup ? 'new' : 'returning', ...why() })
    return answer.signup ? { ok: true, ticket: answer.signup } : { ok: true, user: await fullUser(answer.user) }
  } catch { return stepFailed('verify', { ok: false, error: 'serviceDown' }) }
}
// Continuing past the form is the reader's agreement to the terms (the line under its button says so).
// Role and affiliation are asked after sign-in, on the onboarding's second page.
export async function register(ticket) {
  try {
    const answer = await api('/signup', { ticket, accept: true, page: location.pathname.startsWith('/en/') ? 'en' : 'zh' })
    if (answer.status === 200 && answer.user) track('signup-done', why())
    return stepFailed('signup', answer.status === 200 && answer.user ? { ok: true, user: await fullUser(answer.user) } : failed(answer))
  } catch { return stepFailed('signup', { ok: false, error: 'serviceDown' }) }
}

export async function passwordLogin(email, password) {
  try {
    const answer = await api('/password-login', { email, password })
    if (answer.status === 200 && answer.user) track('login-password', why())
    return stepFailed('password', answer.status === 200 && answer.user ? { ok: true, user: await fullUser(answer.user) } : failed(answer))
  } catch { return stepFailed('password', { ok: false, error: 'serviceDown' }) }
}
/** Whether the signed-in reader has a password: true, false, or null when it cannot be told. */
export async function passwordStatus() {
  if (previewEnabled) return Boolean(auth.user && previewRead('pw:' + auth.user.email.toLowerCase()))
  try { const answer = await api('/password'); return answer.status === 200 ? Boolean(answer.set) : null } catch { return null }
}
/** Sets the password; `code` is one mailed to the reader's own address by sendCode. */
export async function setPassword(code, password) {
  if (previewEnabled) {
    if (code !== '123456') return { ok: false, error: 'invalidDemo' }
    if (password.length < 8) return { ok: false, error: 'weakPassword' }
    previewWrite('pw:' + auth.user.email.toLowerCase(), password)
    return { ok: true }
  }
  try {
    const answer = await api('/password', { code, password })
    if (answer.status === 200) track('password-set')
    return answer.status === 200 ? { ok: true } : failed(answer)
  } catch { return { ok: false, error: 'serviceDown' } }
}

// ---- who signed in on this browser last, and how (12-28) ----
// Kept in this browser only, so a returning reader sees a sign-in form with the address filled in
// instead of the pitch for new readers. 换一个邮箱 forgets it; signing out keeps it.
const LAST = 'iqf-last-login'
export function lastLogin() {
  try {
    const value = JSON.parse(localStorage.getItem(LAST))
    return value && typeof value.email === 'string' && value.email.includes('@') ? { email: value.email, method: value.method === 'password' ? 'password' : 'code' } : null
  } catch { return null }
}
export function forgetLogin() { try { localStorage.removeItem(LAST) } catch { /* private mode */ } }
function rememberLogin(email, method) {
  try { if (email) localStorage.setItem(LAST, JSON.stringify({ email, method })) } catch { /* private mode */ }
}

export function openLogin(reason = 'default', vars = {}) {
  if (!accountEnabled || auth.unavailable || hasAccount.value || auth.dialog) return
  auth.dialog = { mode: reason === 'auto' ? 'auto' : 'login', reason, vars }
  track('login-shown', { why: reason })
}
// Content prompts use the compact form. Only an explicit action on the same page
// can resume after verification. Dismissal discards the action.
export function requireLogin(reason, action) {
  if (signedIn.value) { action?.(); return }
  if (auth.dialog) return
  auth.dialog = { mode: 'prompt', reason, action, path: location.pathname }
  track('login-shown', { why: reason || 'prompt' })
}

/** A link to a page that needs an account (12-28): signed in, it is followed; otherwise the reader is asked first, then taken there.
 * VitePress's router reads clicks first (capture), so the link also needs class vp-raw while signed out: `:class="{ 'vp-raw': !signedIn }"`. */
export function gateLink(reason, event) {
  if (signedIn.value) return
  event.preventDefault()
  const href = event.currentTarget.href
  requireLogin(reason, () => location.assign(href))
}
/** A search box on a filtered list (12-28): focusing it asks the reader to sign in first. */
export function gateFocus(reason, event) {
  if (signedIn.value) return
  const el = event.target
  el.blur()
  requireLogin(reason, () => nextTick(() => el.focus()))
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
  if (auth.dialog && !auth.user) track('login-close', why())
  if (auth.dialog?.mode === 'auto' && !auth.user) window.dispatchEvent(new Event('iqf:dismiss-auto'))
  auth.dialog = null
}
/** Signed in: `fields` is the reader the account service answered with (live), or the demo reader. */
export function signIn(fields, method = 'code') {
  if (!accountEnabled) return
  rememberLogin(fields.email, method)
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
  // Not asked yet: the two pages come first and the reader ends on the page they were reading. What they
  // clicked is not clicked for them afterwards (12-29), except the request form, which they asked to open, and
  // the launch mail, which they asked for.
  if (notAsked(auth.user)) { auth.resume = ['request', 'launch'].includes(intent) && action ? { action, path } : null; return }
  if (action) nextTick(() => {
    if (signedIn.value && location.pathname === path) action()
  })
  if (intent === 'weekly') openAccount('weekly')
}
/** After the two pages: what was held back by them. */
export function resumeAfterOnboarding() {
  const held = auth.resume
  auth.resume = null
  if (held && location.pathname === held.path) nextTick(held.action)
}

// Changes from the personal page, one at a time, in order. The page shows them at once; the answer of
// the last one is what the account holds.
let queue = Promise.resolve()
export function updateReader(fields) {
  if (!accountEnabled || !auth.user) return Promise.resolve(false)
  const { email } = auth.user
  // the first answers of the two onboarding pages (an edit later is not counted again)
  // which settings readers change on the personal page and elsewhere (saving a page, following, the digest): once per field and page;
  // not the onboarding's answers, which are onboarding-done
  if (!('purposes' in fields)) for (const what of Object.keys(fields)) if (!['email', 'setup_nudge', 'purposes', 'purpose_detail', 'purpose_note'].includes(what)) trackOnce('account-change', { what }, 'account-change:' + what)
  if ('purposes' in fields && notAsked(auth.user)) track('onboarding-done', { purposes: String((fields.purposes || []).length), weekly: fields.subscribed === true ? 'yes' : 'no' })
  // The reader changed the areas or digest sections that were set for them: the overview stops reminding (AccountHome.vue).
  if (('topics' in fields || 'feeds' in fields) && !('setup_nudge' in fields) && auth.user.setup_nudge && auth.user.setup_nudge !== 'done') fields = { ...fields, setup_nudge: 'done' }
  Object.assign(auth.user, { ...fields, email })
  if (previewEnabled) {
    previewWrite('current', auth.user)
    previewWrite('reader:' + email.toLowerCase(), auth.user)
    return Promise.resolve(true)
  }
  const page = location.pathname.startsWith('/en/') ? 'en' : 'zh'
  // Each field goes where it is kept: role and affiliation to the account, the page's choices to its settings,
  // the weekly digest to the subscription service (topics and language too, when the reader has a row there).
  const profile = {}, settings = {}, weekly = {}
  if ('role' in fields) profile.role = fields.role
  if ('org' in fields) profile.affiliation = fields.org
  for (const key of ['topics', 'follows', 'reading', 'feeds', 'skills', 'language', 'purposes', 'purpose_detail', 'purpose_note', 'overview', 'overview_left', 'setup_nudge']) if (key in fields) settings[key] = fields[key]
  if ('subscribed' in fields) weekly.subscribed = fields.subscribed
  // Subscribed from the onboarding: the account service tells the team with the other answers, not twice (12-30)
  if ('purposes' in fields && fields.subscribed === true) weekly.onboarding = true
  if ('launchNotify' in fields) Object.assign(weekly, { launch_notify: Boolean(fields.launchNotify), path: location.pathname })
  const hasRow = fields.subscribed === true || (auth.user.weekly && !['none', 'unknown'].includes(auth.user.weekly))
  if (hasRow && 'topics' in fields) weekly.topics = fields.topics
  if (hasRow && 'language' in fields) weekly.language = fields.language
  if (fields.subscribed === true && !('topics' in weekly)) weekly.topics = auth.user.topics || []  // the topics picked under 关注
  auth.saving++
  const job = queue.then(async () => {
    try {
      const answers = []
      if (Object.keys(profile).length) answers.push(await api('/profile', profile))
      if (Object.keys(settings).length) answers.push(await api('/settings', settings))
      if (Object.keys(weekly).length) answers.push(await api('', { ...weekly, page }, WEEKLY))
      const bad = answers.find(a => a.status !== 200)
      if (!bad && auth.user?.email === email) {
        if (auth.saving === 1) auth.user = await fullUser({ ...auth.user, affiliation: auth.user.org })  // nothing else waiting: show what is stored
        auth.error = ''
        tell()
        return true
      }
      auth.error = bad?.status === 401 && bad.error === 'signed_out' ? 'signedOut' : 'saveFailed'
    } catch { auth.error = 'saveFailed' }
    await refresh()  // show what the account really holds
    return false
  }).finally(() => { auth.saving-- })
  queue = job.catch(() => {})
  return job
}
export async function signOut() {
  if (auth.user) track('logout')
  auth.dialog = null
  auth.onboarding = null
  auth.resume = null
  auth.requests = false
  if (previewEnabled) previewWrite('current', null)
  if (accountMode === 'live') {
    try { await api('/logout', {}) } catch { /* the cookie stays until it expires; the page forgets it now */ }
    tell()
  }
  auth.user = null
}
