import test from 'node:test'
import assert from 'node:assert/strict'
import { installBackNav, cameFromSite } from '../../../docs/.vitepress/theme/backNav.mjs'

// 模拟浏览器的 history：只记一串条目和当前位置。
function fakeWindow() {
  const entries = [null]
  let at = 0
  const history = {
    get state() { return entries[at] },
    pushState(state) { entries.splice(at + 1); entries.push(state); at++ },
    replaceState(state) { entries[at] = state },
    back() { at = Math.max(0, at - 1) },
  }
  return { history }
}

test('直接打开的页面没有站内上一页，站内跳转后才有', () => {
  const win = fakeWindow()
  installBackNav(win)
  win.history.replaceState({}, '')
  assert.equal(cameFromSite(win), false)
  win.history.replaceState({ scrollPosition: 900 }, '')
  win.history.pushState({}, '', '/library/paper/x/')
  assert.equal(cameFromSite(win), true)
  // VitePress 换页后会再 replaceState 一次，层数不能丢
  win.history.replaceState({}, '', '/library/paper/x/')
  assert.equal(cameFromSite(win), true)
  win.history.back()
  assert.equal(cameFromSite(win), false)
  assert.equal(win.history.state.scrollPosition, 900)
})

test('装两次不会把层数算两遍', () => {
  const win = fakeWindow()
  installBackNav(win)
  installBackNav(win)
  win.history.pushState({}, '', '/a')
  assert.equal(win.history.state.iqfDepth, 1)
})
