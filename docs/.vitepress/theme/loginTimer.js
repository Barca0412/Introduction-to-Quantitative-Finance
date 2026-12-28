import { afterClose, isReaderPath, makeStore, readState, saveState, KEYS } from './subscribeSchedule.mjs'
import { countReading } from './loginSchedule.mjs'
import { auth, entryPrompt, loadAuth, openLogin, previewEnabled } from './auth.js'

let uninstall
export function installLoginTimer() {
  if (!previewEnabled || uninstall) return
  const storage = name => {
    try { return makeStore(window[name]) } catch { return makeStore() }
  }
  // Only the dismissal interval persists across visits. Never import the old
  // localStorage seconds, which may already have reached the trigger threshold.
  const local = storage('localStorage'), session = storage('sessionStorage')
  const key = k => k.replace('iqf-subscribe-', 'iqf-login-preview-')
  const backend = k => k === KEYS.round ? local : session
  const store = { get: k => backend(k).get(key(k)), set: (k,v) => backend(k).set(key(k),v) }
  const page = {
    last: Number(session.get('iqf-login-preview-last')) || 0,
    round: Number(session.get('iqf-login-preview-round-seen')) || 0,
    dwell: 0, path: '',
  }
  function save(state) {
    page.round = state.round
    saveState(store,state)
    session.set('iqf-login-preview-last',page.last)
    session.set('iqf-login-preview-round-seen',state.round)
  }
  const pause = () => { page.dwell = 0 }
  const interval = setInterval(() => {
    loadAuth()
    if (!auth.ready || auth.user || auth.dialog || auth.covers || auth.cuts ||
        document.visibilityState !== 'visible' || !document.hasFocus() ||
        isReaderPath(location.pathname) || entryPrompt(location.pathname.replace(/^\/en\//, '/')) ||
        /login-preview|\/(?:subscribe|account)\//.test(location.pathname) ||
        document.querySelector('[aria-modal="true"],dialog[open]')) return pause()
    const state = readState(store)
    if (countReading(state, page, location.pathname, Date.now())) openLogin('auto')
    save(state)
  }, 1000)
  const dismiss = () => { pause(); save(afterClose(readState(store))) }
  const restart = () => { pause(); save({ ...readState(store), seconds: 0 }) }
  const events = { 'iqf:dismiss-auto': dismiss, 'iqf:restart-reading': restart, blur: pause, pageshow: pause }
  for (const [name, handler] of Object.entries(events)) window.addEventListener(name, handler)
  uninstall = () => {
    clearInterval(interval)
    for (const [name, handler] of Object.entries(events)) window.removeEventListener(name, handler)
    uninstall = null
  }
}
if (import.meta.hot) import.meta.hot.dispose(() => uninstall?.())
