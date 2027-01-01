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

// 登录状态等后加载的组件接管完再放出来（hydrationGate.js，1-1）。雷达论文页在正式站复现过：登录状态比组件脚本
// 先到时，整条工具栏被挪进登录框、压到导航栏上面。每个测试用新的模块副本，互不影响。
const freshGate = () => import(`../../../docs/.vitepress/theme/hydrationGate.js?t=${Math.random()}`)
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

test('后加载的组件还没接管完，登录状态先不放出来', async () => {
  globalThis.window ??= {}
  const { gateLoader, afterHydration } = await freshGate()
  let finish
  const load = gateLoader(() => new Promise((r) => { finish = r }))
  const loading = load()
  let released = false
  afterHydration().then(() => { released = true })
  await tick(20)
  assert.equal(released, false, '组件脚本还没到')
  finish('component')
  assert.equal(await loading, 'component', '加载结果原样交给 Vue')
  await tick(5)
  assert.equal(released, true, '脚本到了、接管完（下一个宏任务）就放出来')
})

test('没有后加载的组件时立即放出；放出以后站内跳转的加载不再拦', async () => {
  globalThis.window ??= {}
  const { gateLoader, afterHydration } = await freshGate()
  let released = false
  afterHydration().then(() => { released = true })
  await tick()
  assert.equal(released, true)
  let finish
  gateLoader(() => new Promise((r) => { finish = r }))()
  let again = false
  afterHydration().then(() => { again = true })
  await tick()
  assert.equal(again, true, '第一次放出以后不再等')
  finish()
})

test('脚本加载失败也会放出；迟迟不到时最多等 limit 毫秒', async () => {
  globalThis.window ??= {}
  const { gateLoader, afterHydration } = await freshGate()
  const broken = gateLoader(() => Promise.reject(new Error('chunk failed')))
  await assert.rejects(broken(), /chunk failed/)
  await tick(5)
  let released = false
  afterHydration().then(() => { released = true })
  await tick()
  assert.equal(released, true, '失败的加载不会让登录状态一直不放')

  const gate2 = await freshGate()
  gate2.gateLoader(() => new Promise(() => {}))()
  let late = false
  gate2.afterHydration(30).then(() => { late = true })
  await tick(10)
  assert.equal(late, false)
  await tick(40)
  assert.equal(late, true, '超过 limit 照旧放出，页面不会一直不锁')
})

test('所有后加载的组件都经过 gateLoader，账号状态放出前先等它们', () => {
  const index = read('docs/.vitepress/theme/index.js')
  assert.match(index, /const asyncComponent = load => defineAsyncComponent\(gateLoader\(load\)\)/)
  for (const name of ['PdfReader', 'CodeViewer', 'ConferenceSession']) assert.match(index, new RegExp(`const ${name} = defineAsyncComponent\\(gateLoader\\(`), name)
  assert.match(read('docs/.vitepress/theme/navigationViews.js'), /loader: gateLoader\(loaders\[path\]\)/)
  const catalog = read('docs/.vitepress/theme/components/library/ReportCatalog.vue')
  assert.equal((catalog.match(/defineAsyncComponent\(gateLoader\(/g) || []).length, 3)
  // 主题里不许再有不经过 gateLoader 的 defineAsyncComponent
  for (const file of ['index.js', 'navigationViews.js', 'components/library/ReportCatalog.vue']) {
    const uses = read(`docs/.vitepress/theme/${file}`).match(/defineAsyncComponent\((?!gateLoader|\{)/g) || []
    assert.equal(uses.length, 0, file)
  }
  const auth = read('docs/.vitepress/theme/auth.js')
  assert.match(auth, /if \(!auth\.ready\) await afterHydration\(\)\n  auth\.user = user/)
  assert.match(auth, /return \(loading = afterHydration\(\)\.then\(/)
})
