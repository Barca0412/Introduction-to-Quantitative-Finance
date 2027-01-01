// 全景图页（/atlas/、/en/atlas/）的浏览器检查，本机跑（12-30）：控制台不能有报错，登录前后点图、切标签都正常。
//
//   node scripts/site/test/atlas-console.browser.mjs [--repo 仓库目录] [--shots 截图目录] [--serve]
//   --serve 只构建小站并开着服务，不跑检查，方便自己用浏览器看
//
// 不用整站构建（要二十多分钟）：脚本在临时目录搭一个只有全景图两页的小站，主题只挂全景图组件
// （和正式站一样异步加载）和登录框，样式用正式站的；用仓库里的 node_modules 构建（DEBUG 打开 Vue 的
// hydration 细节，属性对不上也会报），再起一个本机服务：静态文件 + 假的账号接口
// （/account/api/me 按 cookie 回「没登录」或一位读者）。浏览器是本机的 Chrome，无头模式，经 DevTools 协议驱动，
// 不用装 Playwright。需要 Node 22 以上（自带 WebSocket）。
//
// 查两类老问题：
//   1. SVG 里的链接让 VitePress 的链接预取报 "Cannot read properties of undefined (reading 'replace')"（svgLinks.js）
//   2. 全景图组件异步加载，「谁登录了」的请求先回来时，接管时属性和 HTML 对不上（auth.js 的 useLoginLocked）：
//      没登录时图不带 inert、论文小方块仍带链接。脚本把全景图组件的代码拖慢 1.5 秒，稳定造出这种先后顺序。
//   3. 同一原因的另一种样子（1-1 雷达论文页，正式站复现）：模板里 v-if 出登录框时，Vue 把节点挂错，整条工具栏
//      被挪进登录框、压到页面最上面，登录表单不见了。小站加一页 /lock-probe/，组件照雷达论文页的结构写
//      （LoginCover 从工具栏下沿盖起 + 工具栏 inert），同样拖慢 1.5 秒。修法是 hydrationGate.js：
//      后加载的组件接管完，登录状态才放出来。
// --repo 指向旧版本的导出目录（要有 node_modules），可以看到修之前会失败在哪。
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : '' }
const REPO = resolve(option('--repo') || join(dirname(fileURLToPath(import.meta.url)), '../../..'))
const SHOTS = option('--shots') ? resolve(option('--shots')) : ''
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const THEME = join(REPO, 'docs/.vitepress/theme')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- 1. 小站 ----
function writeSite(dir) {
  const page = (lang) => `---\nlayout: page\nsidebar: false\ntitle: ${lang === 'en' ? 'AI × Finance Atlas' : 'AI × 金融全景图'}\n---\n\n<AtlasPage />\n`
  mkdirSync(join(dir, '.vitepress/theme'), { recursive: true })
  mkdirSync(join(dir, 'atlas'), { recursive: true })
  mkdirSync(join(dir, 'en/atlas'), { recursive: true })
  writeFileSync(join(dir, 'atlas/index.md'), page('zh'))
  writeFileSync(join(dir, 'en/atlas/index.md'), page('en'))
  writeFileSync(join(dir, 'index.md'), '# atlas check\n')
  mkdirSync(join(dir, 'lock-probe'), { recursive: true })
  writeFileSync(join(dir, 'lock-probe/index.md'), '---\nlayout: page\nsidebar: false\ntitle: lock probe\n---\n\n<LockProbe />\n')
  // 照雷达论文页（RadarPapers.vue）的结构：标题、v-if 的登录框从工具栏下沿盖起、工具栏和列表 inert
  writeFileSync(join(dir, '.vitepress/theme/LockProbe.vue'), `<script setup>
import { computed, ref } from 'vue'
import { auth, signedIn } from ${JSON.stringify(join(THEME, 'auth.js'))}
import LoginCover from ${JSON.stringify(join(THEME, 'components/auth/LoginCover.vue'))}
const title = ref(null)
const toolbar = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
</script>
<template>
  <div class="probe">
    <h1 ref="title" class="probe-title">论文列表</h1>
    <LoginCover v-if="locked" :below="toolbar" :keep="title" title="登录后查看论文列表" lead="检查用" />
    <div ref="toolbar" class="probe-toolbar" :inert="locked || undefined"><input id="probe-q" placeholder="搜标题"><button type="button">本周</button></div>
    <div class="probe-list" :inert="locked || undefined"><p v-for="i in 30" :key="i">第 {{ i }} 篇</p></div>
  </div>
</template>
`)
  writeFileSync(join(dir, '.vitepress/config.mjs'), `export default {
  title: 'atlas check',
  vite: {
    define: { __SITE_GITHUB_STARS__: '0', __LOCALE_PAGES__: '{}', __HF_DATASET_REPO__: '""', __SITE_FILING__: 'false',
      __SITE_BUILT_AT__: ${JSON.stringify(JSON.stringify(new Date().toISOString()))}, __RADAR_RELEASE_URL__: '""' },
    server: { fs: { allow: [${JSON.stringify(REPO)}, ${JSON.stringify(dir)}] } },
    logLevel: 'warn',
  },
}
`)
  const svgLinks = join(THEME, 'svgLinks.js')
  const gate = join(THEME, 'hydrationGate.js')
  const theme = (p) => JSON.stringify(join(THEME, p))
  writeFileSync(join(dir, '.vitepress/theme/index.js'), `import { defineAsyncComponent, h } from 'vue'
import DefaultTheme from 'vitepress/theme'
import ${theme('tokens.css')}
import ${theme('content.css')}
import ${theme('style.css')}
import LoginDialog from ${theme('components/auth/LoginDialog.vue')}
${existsSync(svgLinks) ? `import { patchSvgLinkPathname } from ${JSON.stringify(svgLinks)}` : 'const patchSvgLinkPathname = () => {}'}
${existsSync(gate) ? `import { gateLoader } from ${JSON.stringify(gate)}` : 'const gateLoader = (load) => load'}
// 和正式站一样：页面组件异步加载，经过 gateLoader（navigationViews.js 的 view()、index.js 的 asyncComponent）
const AtlasPage = defineAsyncComponent(gateLoader(() => import(${theme('components/atlas/AtlasPage.vue')})))
const LockProbe = defineAsyncComponent(gateLoader(() => import('./LockProbe.vue')))
export default {
  extends: DefaultTheme,
  Layout: () => [h(DefaultTheme.Layout), h(LoginDialog)],
  enhanceApp({ app }) {
    if (typeof window !== 'undefined') patchSvgLinkPathname()
    app.component('AtlasPage', AtlasPage)
    app.component('LockProbe', LockProbe)
  },
}
`)
  symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'))
}

function run(cmd, argv, env) {
  return new Promise((ok, fail) => {
    const child = spawn(cmd, argv, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { out += d })
    child.on('exit', (code) => (code === 0 ? ok(out) : fail(new Error(`${cmd} exited ${code}\n${out.slice(-3000)}`))))
  })
}

// ---- 2. 本机服务：静态文件 + 假账号接口 ----
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.avif': 'image/avif' }
function serve(dist) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const cookie = req.headers.cookie || ''
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (url.pathname === '/account/api/me') {
      return json(200, { user: cookie.includes('check_user=1') ? { id: 'u-check', email: 'reader@example.test', name: 'Reader' } : null })
    }
    if (url.pathname === '/account/api/settings') return json(200, { settings: { purposes: ['research'], role: 'student' } })
    if (url.pathname.startsWith('/account/api') || url.pathname.startsWith('/api/')) return json(404, {})
    // 「谁登录了」先回来：全景图组件的代码拖慢
    if (cookie.includes('check_slow=1') && /\/(?:AtlasPage|LockProbe)\.[\w-]+\.js$/.test(url.pathname)) await sleep(1500)
    let file = join(dist, decodeURIComponent(url.pathname))
    if (url.pathname.endsWith('/')) file = join(file, 'index.html')
    else if (!extname(file) && existsSync(file + '.html')) file += '.html'
    if (!file.startsWith(dist) || !existsSync(file)) { res.writeHead(404, { 'content-type': TYPES['.html'] }); return res.end(existsSync(join(dist, '404.html')) ? readFileSync(join(dist, '404.html')) : 'not found') }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' })
    res.end(readFileSync(file))
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)))
}

// ---- 3. Chrome，经 DevTools 协议 ----
async function openChrome(profile) {
  const port = 9400 + Math.floor(Math.random() * 400)
  const proc = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  let target
  for (let i = 0; i < 100 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page') } catch { /* not up yet */ }
    if (!target) await sleep(100)
  }
  if (!target) throw new Error('Chrome 没有启动：' + CHROME)
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((ok) => { ws.onopen = ok })
  let id = 0
  const waiting = new Map()
  const log = []
  ws.onmessage = (event) => {
    const m = JSON.parse(event.data)
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id) }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails
      log.push({ kind: 'exception', text: d.exception?.description?.split('\n')[0] || d.text })
    }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      log.push({ kind: m.params.type, text: m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300) })
    }
  }
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const n = ++id
    waiting.set(n, (m) => (m.error ? fail(new Error(method + ': ' + m.error.message)) : ok(m.result)))
    ws.send(JSON.stringify({ id: n, method, params }))
  })
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Network.enable')
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error('页面脚本出错：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text))
    return r.result.value
  }
  const waitFor = async (expression, what, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await evaluate(expression)) return
    throw new Error('等不到：' + what)
  }
  const click = async (x, y) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  const exited = new Promise((ok) => proc.once('exit', ok))
  return { send, evaluate, waitFor, click, log, async close() { ws.close(); proc.kill(); await Promise.race([exited, sleep(5000)]) } }
}

// ---- 4. 各项检查 ----
const results = []
async function scenario(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log('  通过 ', name) }
  catch (error) { results.push({ name, ok: false, error: error.message }); console.log('  失败 ', name, '\n        ', error.message.split('\n').join('\n         ')) }
}
const fail = (message) => { throw new Error(message) }
const PROBE = `(() => {
  const fig = document.querySelector('.atlas-fig')
  const links = [...document.querySelectorAll('.atlas-fig svg a')]
  return { tab: document.querySelector('.atlas-chart')?.id || '', title: document.querySelector('.atlas-chart h2')?.textContent || '',
    inert: !!fig?.hasAttribute('inert'), links: links.length, linked: links.filter((a) => a.getAttribute('href')).length,
    svg: !!fig?.querySelector('svg'), cut: !!document.querySelector('.login-cut'), dialog: !!document.querySelector('.login-dialog, [role=dialog]') }
})()`

async function main() {
  if (!existsSync(join(REPO, 'node_modules/vitepress'))) fail(`${REPO} 下没有 node_modules（先 npm ci，或链到别的工作树的 node_modules）`)
  // 真实路径：macOS 的临时目录 /var 是 /private/var 的链接，VitePress 算出的页面路径会带上整段目录
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-check-')))
  const cleanup = () => {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch (error) { console.warn('临时目录没删掉：' + dir + '（' + error.code + '）') }
  }
  let server, browser
  try {
    writeSite(dir)
    console.log('构建小站…')
    await run(process.execPath, [join(REPO, 'node_modules/vitepress/bin/vitepress.js'), 'build', dir], { VITE_ACCOUNT: 'live', DEBUG: 'atlas-check:none', NODE_OPTIONS: '--max-old-space-size=4096' })
    server = await serve(join(dir, '.vitepress/dist'))
    const origin = `http://127.0.0.1:${server.address().port}`
    if (args.includes('--serve')) { console.log('小站开着：' + origin + '/atlas/（Ctrl+C 结束）'); await new Promise(() => {}) }
    browser = await openChrome(join(dir, 'chrome'))
    const { send, evaluate, waitFor, click, log } = browser
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    const setCookies = async ({ user = false, slow = false }) => {
      await send('Network.clearBrowserCookies')
      for (const [name, on] of [['check_user', user], ['check_slow', slow]]) if (on) await send('Network.setCookie', { name, value: '1', url: origin })
    }
    // 打开一页，等全景图组件的代码到了、接管完、登录状态到了、预取跑过（requestIdleCallback 之后进入视野的链接）。
    // 不能只等图出现：服务器写的 HTML 里本来就有图。
    const open = async (path, who) => {
      await setCookies(who)
      await send('Page.navigate', { url: 'about:blank' })
      log.length = 0
      await send('Page.navigate', { url: origin + path })
      await waitFor(`location.pathname === ${JSON.stringify(path.split('#')[0])} && performance.getEntriesByType('resource').some((e) => /\\/AtlasPage\\.[\\w-]+\\.js$/.test(e.name) && e.responseEnd > 0)`, path + ' 的全景图组件')
      await waitFor(`!!document.querySelector('.atlas-fig > *')`, path + ' 的图')
      await sleep(1500)
      return evaluate(PROBE)
    }
    const clean = (where) => {
      const bad = log.filter((e) => e.kind === 'exception' || /hydrat|mismatch/i.test(e.text))
      if (!bad.length) return
      // 同一句话（比如每个小方块各报一次 href 对不上）只列一次，后面写次数
      const counts = new Map()
      for (const e of bad) { const line = `[${e.kind}] ${e.text.split('\n').slice(0, 3).join(' ').replace(/\s+/g, ' ')}`; counts.set(line, (counts.get(line) || 0) + 1) }
      fail(`${where} 控制台报错：\n${[...counts].map(([line, n]) => (n > 1 ? `${line}（${n} 次）` : line)).join('\n')}`)
    }
    const shot = async (file, title) => {
      if (!SHOTS) return
      mkdirSync(SHOTS, { recursive: true })
      const counts = new Map()
      for (const e of log.filter((e) => e.kind === 'exception' || /hydrat|mismatch/i.test(e.text))) {
        const line = e.text.split('\n').slice(0, 3).join(' ').replace(/\s+/g, ' ').replace(/^\[Vue warn\]: /, '').slice(0, 150)
        counts.set(line, (counts.get(line) || 0) + 1)
      }
      const lines = [...counts].slice(0, 8).map(([line, n]) => (n > 1 ? `${line}（${n} 次）` : line))
      await evaluate(`(() => { window.scrollTo(0, 0); const box = document.createElement('div'); box.id = 'check-console';
        box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;width:560px;padding:12px 14px;background:#111;color:#eee;font:12px/1.5 Menlo,monospace;border-radius:6px;white-space:pre-wrap';
        box.textContent = ${JSON.stringify(title)} + '\\n' + (${JSON.stringify(lines)}.length ? ${JSON.stringify(lines)}.map((l) => '✕ ' + l).join('\\n') : '控制台没有报错');
        document.body.appendChild(box) })()`)
      await sleep(300)
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(SHOTS, file), Buffer.from(data, 'base64'))
      await evaluate(`document.getElementById('check-console')?.remove()`)
    }
    // 在图里找一个看得见、点得到（不在登录遮罩下）的元素，返回中心点
    const target = (selector) => evaluate(`(() => {
      for (const el of document.querySelectorAll(${JSON.stringify(selector)})) {
        const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2
        if (!r.width || y < 120 || y > innerHeight - 20) continue
        const hit = document.elementFromPoint(x, y)
        if (hit && (hit === el || el.contains(hit))) return { x, y }
      }
      return null
    })()`)

    console.log('检查（窗口 1440×900）：')
    for (const path of ['/atlas/', '/en/atlas/']) {
      await scenario(`${path} 没登录，登录状态比全景图组件先到`, async () => {
        const p = await open(path, { slow: true })
        await waitFor(`document.querySelector('.login-cut') !== null`, '登录遮罩')
        if (path === '/atlas/') await shot('atlas-signed-out.png', `没登录，登录状态先到（全景图组件拖慢 1.5 秒）\n图上 inert：${p.inert ? '有' : '没有'}　带链接的小方块：${p.linked}/${p.links}`)
        clean(path)
        if (!p.inert) fail('图上没有 inert：没登录也能点图、Tab 键能进图')
        if (p.linked) fail(`没登录，还有 ${p.linked}/${p.links} 个论文小方块带着链接`)
      })
    }
    await scenario('/atlas/ 没登录，正常加载：点论文小方块不会直接进论文页', async () => {
      const p = await open('/atlas/', {})
      clean('/atlas/')
      if (!p.inert || p.linked) fail(`inert=${p.inert}，带链接的小方块 ${p.linked}`)
      await evaluate(`document.querySelector('.atlas-fig').removeAttribute('inert')`) // 只为点到小方块，看点了以后怎样
      const at = await target('.atlas-fig svg a')
      if (!at) fail('图上找不到能点的小方块')
      await click(at.x, at.y)
      await sleep(800)
      const path = await evaluate('location.pathname')
      if (path !== '/atlas/') fail('没登录点小方块直接进了 ' + path)
      if (!(await evaluate(`!!document.querySelector('.login-dialog, [role=dialog]')`))) fail('点了以后没弹登录框')
    })
    for (const hash of ['#flow', '#chain', '#map', '#scatter']) {
      await scenario(`/atlas/${hash} 直接打开：控制台干净`, async () => {
        const p = await open('/atlas/' + hash, {})
        clean(hash)
        if (p.tab !== hash.slice(1)) fail(`打开的是 ${p.tab}，应是 ${hash.slice(1)}`)
      })
    }
    for (const who of [{}, { user: true }]) {
      const label = who.user ? '已登录' : '没登录'
      await scenario(`${label}：四个标签依次切换`, async () => {
        await open('/atlas/', who)
        for (const [i, tab] of ['flow', 'chain', 'map', 'scatter', 'flow'].entries()) {
          const at = await evaluate(`(() => { const a = document.querySelector('.atlas-tabs a.sb-i[href="#${tab}"]'); const r = a.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
          await click(at.x, at.y)
          await waitFor(`document.querySelector('.atlas-chart')?.id === '${tab}' && !!document.querySelector('.atlas-fig svg, .atlas-fig table, .atlas-fig .chain')`, `第 ${i + 1} 步切到 ${tab}`)
          await sleep(400)
          const p = await evaluate(PROBE)
          if (!p.title) fail(tab + ' 没有标题')
          if (who.user && p.inert) fail(tab + '：已登录，图却是 inert')
          if (!who.user && !p.inert) fail(tab + '：没登录，图没有 inert')
          if (!who.user && p.linked) fail(`${tab}：没登录，还有 ${p.linked} 个链接`)
          if (who.user && p.links && !p.linked) fail(tab + '：已登录，图里的链接被去掉了')
        }
        clean('切换标签')
      })
    }
    // 雷达论文页那种结构（1-1）：登录框是 v-if 出来的、从工具栏下沿盖起
    const PROBE_LOCK = `(() => {
      const cover = document.querySelector('.login-cover')
      const bar = document.querySelector('.probe-toolbar')
      return { cover: !!cover, card: !!cover?.querySelector('.lc-card'), coverInBody: cover?.parentElement === document.body,
        coverKids: cover ? [...cover.children].map((k) => k.className.split(' ')[0]).join(',') : '',
        barInProbe: !!bar?.closest('.probe'), barInert: !!bar?.hasAttribute('inert'), barTop: Math.round(bar?.getBoundingClientRect().top ?? -1),
        titleTop: Math.round(document.querySelector('.probe-title')?.getBoundingClientRect().top ?? -1) }
    })()`
    const openProbe = async (who) => {
      await setCookies(who)
      await send('Page.navigate', { url: 'about:blank' })
      log.length = 0
      await send('Page.navigate', { url: origin + '/lock-probe/' })
      await waitFor(`performance.getEntriesByType('resource').some((e) => /\\/LockProbe\\.[\\w-]+\\.js$/.test(e.name) && e.responseEnd > 0)`, '/lock-probe/ 的组件')
      await sleep(1500)
      return evaluate(PROBE_LOCK)
    }
    await scenario('/lock-probe/ 没登录，登录状态先到：登录框在正中，工具栏留在原处', async () => {
      const p = await openProbe({ slow: true })
      await shot('lock-probe-signed-out.png', `没登录，登录状态先到（组件拖慢 1.5 秒）\n登录框里有表单：${p.card ? '有' : '没有'}　工具栏还在原处：${p.barInProbe ? '是' : '否'}`)
      clean('/lock-probe/')
      if (!p.cover) fail('没有登录框')
      if (!p.card) fail(`登录框里没有登录表单，装的是：${p.coverKids}`)
      if (!p.barInProbe) fail('工具栏被挪出了页面原来的位置')
      if (p.barTop <= p.titleTop) fail(`工具栏跑到了标题上面（工具栏 ${p.barTop}，标题 ${p.titleTop}）`)
      if (!p.barInert) fail('工具栏没有 inert')
    })
    await scenario('/lock-probe/ 已登录，登录状态先到：没有登录框，工具栏能用', async () => {
      const p = await openProbe({ user: true, slow: true })
      clean('/lock-probe/')
      if (p.cover) fail('已登录还有登录框')
      if (p.barInert) fail('已登录工具栏却是 inert')
    })
    await scenario('/lock-probe/ 没登录，正常加载：登录框在正中', async () => {
      const p = await openProbe({})
      clean('/lock-probe/')
      if (!p.card || !p.barInProbe || !p.barInert) fail(JSON.stringify(p))
    })
    await scenario('已登录，登录状态先到：图可以点，论文小方块带链接', async () => {
      const p = await open('/atlas/', { user: true, slow: true })
      await shot('atlas-signed-in.png', `已登录，登录状态先到\n图上 inert：${p.inert ? '有' : '没有'}　带链接的小方块：${p.linked}/${p.links}`)
      clean('/atlas/')
      if (p.inert) fail('已登录，图却是 inert')
      if (!p.links || p.linked !== p.links) fail(`带链接的小方块 ${p.linked}/${p.links}`)
      if (p.cut) fail('已登录，还盖着登录遮罩')
    })
    await scenario('已登录：点圆角条出说明卡片，点小方块进论文页', async () => {
      await open('/atlas/', { user: true })
      const node = await target('.atlas-fig g.node')
      if (!node) fail('图上找不到能点的圆角条')
      await click(node.x, node.y)
      await waitFor(`!!document.querySelector('.atlas-card')`, '说明卡片')
      await evaluate(`document.querySelector('.atlas-card .ac-close')?.click()`)
      await sleep(300)
      const dot = await target('.atlas-fig svg a[href^="/arxiv/"]')
      if (!dot) fail('图上找不到能点的站内论文小方块')
      await click(dot.x, dot.y)
      await waitFor(`location.pathname.startsWith('/arxiv/paper/')`, '进论文页')
      clean('点小方块')
    })
  } finally {
    await browser?.close()
    server?.close()
    cleanup()
  }
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} 项通过${SHOTS ? `；截图在 ${SHOTS}` : ''}`)
  process.exitCode = failed.length ? 1 : 0
}

main().catch((error) => { console.error(error.message); process.exitCode = 1 })
