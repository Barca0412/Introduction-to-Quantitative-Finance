// 「← 返回」按钮要知道上一页是不是本站：给每次站内跳转记一个层数，存在 history.state 里。
// VitePress 换页用 pushState（层数 +1），记滚动位置用 replaceState（层数不变）；浏览器前进后退时
// state 原样恢复，所以层数大于 0 就说明后退还在本站，可以直接 history.back()，保留列表的筛选和滚动位置。
const depthOf = (state) => Number(state?.iqfDepth) || 0

export function installBackNav(win = window) {
  const h = win.history
  if (h.__iqfBackNav) return
  h.__iqfBackNav = true
  const push = h.pushState.bind(h)
  const replace = h.replaceState.bind(h)
  const asObject = (state) => (state && typeof state === 'object' ? state : {})
  h.pushState = (state, title, url) => push({ ...asObject(state), iqfDepth: depthOf(h.state) + 1 }, title, url)
  h.replaceState = (state, title, url) => replace({ ...asObject(state), iqfDepth: state?.iqfDepth ?? depthOf(h.state) }, title, url)
}

export const cameFromSite = (win = window) => depthOf(win.history.state) > 0
