// "一键订阅"的状态：谁打开了订阅卡片，以及什么时候自动弹出。
// 自动弹出的规则在 subscribeSchedule.mjs：站内读满 45 秒弹第一次；读者每关掉一次，
// 下次要多读的时间翻倍（2、4、8、16 分钟……，不设上限）；订阅后不再弹。
// 只用 localStorage，不用 cookie；存的只是秒数、关掉的次数和"已订阅"，不存邮箱。
import { reactive } from 'vue'
import { accountEnabled, auth, openAccount } from './auth.js'
import { withBase } from 'vitepress'
import { afterClose, isReaderPath, makeStore, readState, saveState, tick } from './subscribeSchedule.mjs'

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

// 登录开着时（VITE_ACCOUNT=live 或本机演示），订阅在个人主页的周报栏里做：没登录先登录（12-27 定）。
// 登录关着时（GitHub Pages 那份、没开开关的构建、账号服务连不上），照旧弹这张订阅卡。
export function openSubscribe(source = 'header') {
  if (accountEnabled && !auth.unavailable) { openAccount('weekly'); return }
  subscribeState.source = source
  subscribeState.round = typeof window === 'undefined' ? 0 : current().round
  subscribeState.open = true
}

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

// 站内阅读计时：每秒走一次，只在页面可见、卡片没开着时计数；每 5 秒存一次，换页、刷新都接着算。
// 在 PDF 阅读页里照样计时，但到点了也不弹，等读者离开阅读页、到了下一页再弹。
export function installSubscribeTimer() {
  if (typeof window === 'undefined' || accountEnabled) return // 登录开着时由 loginTimer.js 计时
  const state = current()
  if (state.subscribed) return
  let sinceSave = 0
  setInterval(() => {
    if (state.subscribed) return
    const due = tick(state, { visible: document.visibilityState === 'visible', open: subscribeState.open, hold: isReaderPath(location.pathname) })
    if (due) {
      saveState(store, state)
      openSubscribe('auto')
      return
    }
    if (++sinceSave >= 5) { sinceSave = 0; saveState(store, state) }
  }, 1000)
}
