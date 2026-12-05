// "一键订阅"的状态：谁打开了订阅卡片，以及什么时候自动弹出。
// 自动弹出的规则在 subscribeSchedule.mjs：站内读满 45 秒弹第一次；读者每关掉一次，
// 下次要多读的时间翻倍（2、4、8、16 分钟……，不设上限）；订阅后不再弹。
// 只用 localStorage，不用 cookie；存的只是秒数、关掉的次数和"已订阅"，不存邮箱。
import { reactive } from 'vue'
import { afterClose, makeStore, readState, saveState, tick } from './subscribeSchedule.mjs'

export const subscribeState = reactive({ open: false, source: '', round: 0 })

let store = null
let schedule = null
function current() {
  if (!store) store = makeStore(typeof localStorage === 'undefined' ? null : safeStorage())
  if (!schedule) schedule = readState(store)
  return schedule
}
function safeStorage() { try { return localStorage } catch { return null } }

export function openSubscribe(source = 'header') {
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
export function installSubscribeTimer() {
  if (typeof window === 'undefined') return
  const state = current()
  if (state.subscribed) return
  let sinceSave = 0
  setInterval(() => {
    if (state.subscribed) return
    const due = tick(state, { visible: document.visibilityState === 'visible', open: subscribeState.open })
    if (due) {
      saveState(store, state)
      openSubscribe('auto')
      return
    }
    if (++sinceSave >= 5) { sinceSave = 0; saveState(store, state) }
  }, 1000)
}
