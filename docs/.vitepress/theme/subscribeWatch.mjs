// 订阅框提交之后，读者常常是在另一台设备（手机）上点确认信里的链接。
// 这里让留在原处的订阅框每隔几秒问一次订阅服务："刚才那次订阅确认了吗？"，确认了就告诉订阅框。
// 问的时候带的是提交时服务器给的一把一次性钥匙（watch），不是邮箱；钥匙一小时后失效。
// 页面不在前台时不问；回到前台时立刻问一次（wake）。
export const WATCH_EVERY_MS = 3000
export const WATCH_FOR_MS = 60 * 60 * 1000

export function watchConfirmation({
  url,
  onConfirmed,
  every = WATCH_EVERY_MS,
  lasts = WATCH_FOR_MS,
  fetchImpl = (...args) => fetch(...args),
  visible = () => document.visibilityState === 'visible',
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  now = () => Date.now(),
}) {
  const startedAt = now()
  let timer = null
  let stopped = false
  let asking = false

  function stop() {
    stopped = true
    if (timer !== null) { clearTimer(timer); timer = null }
  }
  function next() { if (!stopped) timer = setTimer(check, every) }

  async function check() {
    timer = null
    if (stopped || asking) return
    if (now() - startedAt > lasts) return stop()
    if (!visible()) return next()
    asking = true
    try {
      const res = await fetchImpl(url, { cache: 'no-store' })
      if (res.status === 404) return stop() // 钥匙过期，或者服务重启过：不再问
      const body = await res.json()
      if (body.confirmed && !stopped) { stop(); onConfirmed() }
    } catch { /* 断网或服务暂时没回应：下一轮再问 */ } finally {
      asking = false
      next()
    }
  }

  // 页面回到前台：不等下一轮，马上问
  function wake() {
    if (stopped || asking) return
    if (timer !== null) { clearTimer(timer); timer = null }
    return check()
  }

  next()
  return { stop, wake }
}
