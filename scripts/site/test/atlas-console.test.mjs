// 全景图页控制台报错的两处修复（12-30），不开浏览器的部分；开浏览器的检查在 atlas-console.browser.mjs。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { patchSvgLinkPathname } from '../../../docs/.vitepress/theme/svgLinks.js'

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8')

// 和浏览器里一样：SVG 的 href 是 SVGAnimatedString（{ baseVal, animVal }），没有 pathname。
function fakeWindow() {
  class SVGAElement { constructor(href, baseURI) { this.href = { baseVal: href, animVal: href }; this.baseURI = baseURI } }
  return { SVGAElement }
}

test('SVG 里的链接有了和 HTML 链接一样的 pathname，VitePress 预取不再读到 undefined', () => {
  const win = fakeWindow()
  const base = 'https://quant.hfthnu.com/atlas/#flow'
  assert.equal(new win.SVGAElement('/arxiv/paper/2401.01234/', base).pathname, undefined, '补之前就是这样')
  assert.equal(patchSvgLinkPathname(win), true)
  assert.equal(new win.SVGAElement('/arxiv/paper/2401.01234/?from=atlas#top', base).pathname, '/arxiv/paper/2401.01234/')
  assert.equal(new win.SVGAElement('../library/', base).pathname, '/library/', '相对地址按页面地址算')
  assert.equal(new win.SVGAElement('https://arxiv.org/abs/2401.01234', base).pathname, '/abs/2401.01234')
  assert.equal(new win.SVGAElement('/论文/', base).pathname, '/%E8%AE%BA%E6%96%87/', '和 HTML 链接一样是编码后的路径')
  // 没登录时去掉了 href 的小方块：不报错，算成当前页（预取会跳过当前页）
  const bare = new win.SVGAElement('', base)
  bare.href = { baseVal: '', animVal: '' }
  assert.equal(bare.pathname, '/atlas/')
  assert.equal(patchSvgLinkPathname(win), false, '已经有了就不再补')
  assert.equal(patchSvgLinkPathname({}), false, '没有 SVGAElement（服务端渲染）时什么也不做')
  assert.equal(patchSvgLinkPathname(undefined), false)
})

test('主题在浏览器里先补上 SVG 链接的 pathname', () => {
  const index = read('docs/.vitepress/theme/index.js')
  assert.match(index, /import \{ patchSvgLinkPathname \} from '\.\/svgLinks\.js'/)
  assert.match(index, /if\(typeof window!=='undefined'\) patchSvgLinkPathname\(\)/)
})

test('全景图组件挂载后才按登录状态锁，接管时和服务器写的 HTML 一致', () => {
  const auth = read('docs/.vitepress/theme/auth.js')
  assert.match(auth, /export function useLoginLocked\(\) \{\n  const mounted = ref\(false\)\n  onMounted\(\(\) => \{ mounted\.value = true \}\)\n  return computed\(\(\) => mounted\.value && auth\.ready && !signedIn\.value\)/)
  for (const name of ['AtlasPage', 'AtlasFlow', 'AtlasMap']) {
    const source = read(`docs/.vitepress/theme/components/atlas/${name}.vue`)
    assert.match(source, /const locked = useLoginLocked\(\)/, name)
    // 直接用 auth.ready 算锁定，接管时会和 HTML 对不上（全景图组件是异步加载的）
    assert.doesNotMatch(source, /auth\.ready/, name)
  }
})
