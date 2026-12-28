// Local UI review only. No identity provider or mail transport is used here.
import { computed, nextTick, reactive } from 'vue'

export const previewEnabled = import.meta.env.DEV && typeof window !== 'undefined' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
export const auth = reactive({ user: null, ready: false, dialog: null, covers: 0, cuts: 0 })
export const signedIn = computed(() => Boolean(auth.user))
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
export function loadAuth() {
  if (auth.ready || typeof window === 'undefined') return
  auth.user = previewRead('current') || null
  auth.ready = true
}
export function openLogin(reason = 'default', vars = {}) {
  if (!previewEnabled || signedIn.value || auth.dialog) return
  auth.dialog = { mode: reason === 'auto' ? 'auto' : 'login', reason, vars }
}
// Content prompts use the compact form. Only an explicit action on the same page
// can resume after verification. Dismissal discards the action.
export function requireLogin(reason, action) {
  if (signedIn.value) { action?.(); return }
  if (!previewEnabled || auth.dialog) return
  auth.dialog = { mode: 'prompt', reason, action, path: location.pathname }
}

export function entryPrompt(path) {
  if (/^\/news\/item\/[^/]+/.test(path)) return 'news'
  if (/^\/(?:tutorials(?:\/|$)|resources\/method-)/.test(path)) return 'tutorial'
}

export function openPhone() {
  if (previewEnabled && signedIn.value) auth.dialog = { mode: 'phone' }
}
export function openAccount(section = 'profile') {
  if (!signedIn.value && section === 'weekly') { requireLogin('weekly'); return }
  if (!signedIn.value) { openLogin(section); return }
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
export function signIn(fields) {
  if (!previewEnabled) return
  const { reason: intent, action, path } = auth.dialog || {}
  const previous = auth.user?.email === fields.email || !fields.email ? auth.user : null
  auth.user = { ...(previous || {}), ...fields }
  if (!auth.user.name) auth.user.name = auth.user.email.split('@')[0]
  previewWrite('current', auth.user)
  previewWrite('reader:' + auth.user.email.toLowerCase(), auth.user)
  auth.dialog = null
  if (action) nextTick(() => {
    if (signedIn.value && location.pathname === path) action()
  })
  if (intent === 'weekly') openAccount('weekly')
}
// Save only the active demo reader, without closing an open screen or resuming an action.
export function updateReader(fields) {
  if (!previewEnabled || !auth.user) return
  Object.assign(auth.user, { ...fields, email: auth.user.email })
  previewWrite('current', auth.user)
  previewWrite('reader:' + auth.user.email.toLowerCase(), auth.user)
}
export function signOut() {
  previewWrite('current', null)
  auth.dialog = null
  auth.user = null
}
