// Preserve the former card's exports for old callers. It is no longer mounted in the preview.
import { openAccount } from './auth.js'
import { reactive } from 'vue'
import { withBase } from 'vitepress'
import { afterClose, makeStore, readState, saveState } from './subscribeSchedule.mjs'

export const subscribeState = reactive({ open: false, source: '', round: 0 })

// 订阅服务的地址（服务器上的 scripts/site/subscribe/subscribe_server.py）。GitHub Pages 那份站点没有这个服务，转到主站。
export function subscribeEndpoint() {
  const h = location.hostname
  if (h.endsWith('github.io')) return 'https://quant.hfthnu.com/api/subscribe/'
  if (h === 'localhost' || h === '127.0.0.1') return 'http://127.0.0.1:8731/api/subscribe/'
  return withBase('/api/subscribe/')
}

// 读者从周报邮件里自己的链接进来（/subscribe/topics、/subscribe/feedback）：链接末尾 #t=… 是他的令牌。
// 页面顶部的一小段脚本（见这两页的 .md）在统计脚本运行之前就把它从地址里拿掉、放进 sessionStorage，
// 所以令牌不会进访问统计，也不会留在地址栏和浏览历史里。这里把它读出来；读不到返回空字符串。
const TOKEN_KEY = 'iqf-topics-token'
export function readerToken() {
  let value = ''
  try { value = sessionStorage.getItem(TOKEN_KEY) || '' } catch { /* 隐私模式下可能读不了 */ }
  if (!value) { // 页面顶部的脚本没跑（站内跳转过来时）：直接从地址里取，再清掉
    value = new URLSearchParams(location.hash.slice(1)).get('t') || new URLSearchParams(location.search).get('t') || ''
    if (value) history.replaceState(null, '', location.pathname)
  }
  return /^[\w-]{8,80}$/.test(value) ? value : ''
}

let store = null
let schedule = null
function current() {
  if (!store) store = makeStore(typeof localStorage === 'undefined' ? null : safeStorage())
  if (!schedule) schedule = readState(store)
  return schedule
}
function safeStorage() { try { return localStorage } catch { return null } }

export function openSubscribe() { openAccount('weekly') }

export function closeSubscribe() {
  subscribeState.open = false
  if (typeof window === 'undefined') return
  const state = current()
  afterClose(state)
  saveState(store, state)
}

export function markSubscribed() {
  if (typeof window === 'undefined') return
  const state = current()
  state.subscribed = true
  saveState(store, state)
}
