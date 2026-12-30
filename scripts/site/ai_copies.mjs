// 给 AI 访问者的截断版（用户 12-24 定、12-28 确认做进主站登录）。
//
// 人和搜索引擎拿到的网页一字不少：要登录的部分照旧写在 HTML 里，在浏览器里盖住；结构化标记按类名
// iqf-locked 告诉搜索引擎这几块要登录（Google 的「订阅和付费内容」标记，登录墙也适用）。
// 自报是 AI 的访问者（GPTBot、ClaudeBot、ChatGPT-User……，nginx 按 User-Agent 认）拿这里做的另一份：
// 删去带 iqf-locked 的块，在原处写一句平常的说明和本页地址；脚本全部去掉，页面就是静态文字，
// 不会在 AI 的浏览器里重新渲染出全文。iqf-locked-open（雷达单篇页的 arXiv 原文摘要，本来就公开）照旧保留。
//
// 只在打开真实登录的构建里写（VITE_ACCOUNT=live），放在网站目录的 __ai/ 下，路径和原页一样。
// 阅读页、代码页的正文本来就在浏览器里现取（文件在服务器上要登录），HTML 里没有正文，只加说明。
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

export const AI_DIR = '__ai'
const LOCKED = 'iqf-locked'
// 整页都要登录、正文在浏览器里现取的页面（去掉语言前缀后的路径）
const TOOL_PAGES = new Set(['library/read.html', 'library/code.html'])

const NOTE = {
  zh: (url) => `本页其余内容需登录后阅读（免费，邮箱验证码登录）：<a href="${url}">${url}</a>`,
  en: (url) => `The rest of this page is available after signing in (free, with an e-mail code): <a href="${url}">${url}</a>`,
}

const escapeAttr = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** 开始标签里的 class 有没有 iqf-locked 这个词（iqf-locked-open 不算）。 */
function isLocked(tag) {
  const m = /\sclass\s*=\s*"([^"]*)"/i.exec(tag)
  return Boolean(m && m[1].split(/\s+/).includes(LOCKED))
}

/** 从 start（一个开始标签的 <）找到同名元素的结束位置（结束标签之后）。HTML 是 VitePress 生成的，结构完整。 */
function elementEnd(html, start) {
  const name = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start, start + 40))[1].toLowerCase()
  const re = new RegExp(`<(/?)${name}(?=[\\s>/])[^>]*>`, 'gi')
  re.lastIndex = start
  let depth = 0
  for (let m; (m = re.exec(html));) {
    if (m[1]) depth -= 1
    else if (!m[0].endsWith('/>')) depth += 1
    if (depth === 0) return re.lastIndex
  }
  throw new Error(`unclosed <${name}> at ${start}`)
}

/** 删去所有带 iqf-locked 的元素，返回 { html, at }：at 是第一个被删元素原来的位置（没有为 -1）。 */
export function stripLocked(html) {
  let out = ''
  let i = 0
  let at = -1
  const open = /<([a-zA-Z][\w-]*)\b[^>]*>/g
  for (let m; (m = open.exec(html));) {
    if (!isLocked(m[0])) continue
    const end = elementEnd(html, m.index)
    out += html.slice(i, m.index)
    if (at < 0) at = out.length
    i = end
    open.lastIndex = end
  }
  return { html: out + html.slice(i), at }
}

/** 一页的截断版。lang 是页面语言（zh / en），url 是本页正式地址。 */
export function aiCopy(html, { lang, url }) {
  const note = `<p class="iqf-ai-note">${(NOTE[lang] || NOTE.zh)(escapeAttr(url))}</p>`
  let { html: page, at } = stripLocked(html)
  if (at < 0) {
    // 没有可删的块（阅读页、代码页）：说明放在第一个标题后面，没有标题就放在正文开头
    const h1 = page.indexOf('</h1>')
    const main = /<main\b[^>]*>/i.exec(page)
    at = h1 >= 0 ? h1 + 5 : main ? main.index + main[0].length : page.indexOf('>', page.search(/<body\b/i)) + 1
  }
  page = page.slice(0, at) + note + page.slice(at)
  // 脚本全部去掉（结构化标记 application/ld+json 留着），也不预加载脚本
  page = page.replace(/<script\b(?![^>]*type="application\/ld\+json")[^>]*>[\s\S]*?<\/script>/gi, '')
  page = page.replace(/<link\b[^>]*rel="modulepreload"[^>]*>/gi, '')
  return page
}

const langOf = (html) => (/<html[^>]*\slang="en/i.test(html) ? 'en' : 'zh')
const canonicalOf = (html) => /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1] || ''

function* htmlFiles(dir, root = dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (relative(root, path) === AI_DIR) continue
      yield* htmlFiles(path, root)
    } else if (entry.name.endsWith('.html')) yield path
  }
}

/** 构建完以后调用：给所有带 iqf-locked 的页面和阅读页、代码页各写一份截断版，返回写了几份。 */
export function writeAiCopies(outDir, { localePrefixes = [] } = {}) {
  let count = 0
  for (const file of htmlFiles(outDir)) {
    const rel = relative(outDir, file).split(sep).join('/')
    const bare = localePrefixes.reduce((path, prefix) => (prefix && path.startsWith(prefix + '/') ? path.slice(prefix.length + 1) : path), rel)
    const html = readFileSync(file, 'utf8')
    if (!TOOL_PAGES.has(bare) && !/class="[^"]*\biqf-locked(?![\w-])/.test(html)) continue
    const copy = aiCopy(html, { lang: langOf(html), url: canonicalOf(html) })
    if (copy === html) continue
    const target = join(outDir, AI_DIR, rel)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, copy)
    count += 1
  }
  return count
}
