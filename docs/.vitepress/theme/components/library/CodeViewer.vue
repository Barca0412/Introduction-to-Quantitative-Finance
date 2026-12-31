<script setup>
// /library/code?d=<reproduction-code folder>[&f=<file in it>]: one strategy's reproduction code,
// read on the site. Left: its files. Right: the open file: Jupyter notebooks with their outputs
// and formulas, Python and YAML highlighted, Markdown, a CSV preview, images; anything else can be
// downloaded. The files are the server's copies under /files/ (scripts/site/library_files.mjs).
// Rendering libraries (markdown-it, KaTeX, Shiki) load only in the browser, on first use.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { withBase } from 'vitepress'
import 'katex/dist/katex.min.css'
import { data as lib } from '../../library.data.js'
import { data as codeIndex } from '../../libraryCode.data.js'
import { useI18n } from '../../i18n/index.js'
import BackLink from '../BackLink.vue'
import { codeQuery, filesHref, readerQuery } from '../../../../../scripts/site/library_files.mjs'
import { escapeHtml, fileKind, parseCsv, renderCodeDocument } from './codeRender.mjs'
import './code.css'
import { accountMode, openLogin, signedIn } from '../../auth.js'
import LoginCover from '../auth/LoginCover.vue'
import CommentsDrawer from '../auth/CommentsDrawer.vue'
import FileDownload from './FileDownload.vue'
import { askQuota, dropLimit, limitOf } from './fileQuota.mjs'

const { t, link, isZh } = useI18n()
const dir = ref('')
const entry = computed(() => codeIndex.find((c) => c.dir === dir.value) || null)
const file = ref('')
const state = ref('idle') // idle | loading | ready | error | big | readcap
// Sent back here by the server (?limit=…, file-quota.mjs); readCap: today's most of different reports opened.
const limit = ref('')
const readCap = ref(0)
const view = shallowRef(null)
const cut = computed(() => view.value?.cut)
const lockForm = ref(null)
const lockSection = ref(null)
const csv = shallowRef(null)
const zhLang = (text) => (!isZh.value && /[㐀-鿿]/.test(text) ? 'zh' : undefined)

// Files: notebooks first, then READMEs, then the rest; top-level files before those in subfolders
// (an "old version" folder comes after the current notebook).
const rank = (p) => (/\.ipynb$/i.test(p) ? 0 : /(^|\/)readme\.md$/i.test(p) ? 1 : 2)
const depth = (p) => p.split('/').length
const files = computed(() => (entry.value?.files || []).slice().sort((a, b) => rank(a.p) - rank(b.p) || depth(a.p) - depth(b.p) || a.p.localeCompare(b.p, 'zh-CN')))
const fileUrl = (p) => withBase(filesHref(`${dir.value}/${p}`, '/'))
// 登录上线后（VITE_ACCOUNT=live），服务器只给登录的读者完整的笔记本和脚本；没登录时读服务器上生成的预览：
// 前 4 个代码格或前 70 行，外加总数（scripts/site/account/file_previews.py）。登录墙的规则不变，还是露 2 格、30 行。
const previewUrl = (p) => withBase('/code-previews/' + `${dir.value}/${p}`.split('/').map(encodeURIComponent).join('/') + '.json')
let total = null // the whole file's code cells or lines, when only the preview was read
const reports = computed(() => (entry.value?.reports || []).map((p) => {
  const title = entry.value.reportTitles?.[p]
  return { title: title || p.split('/').pop().replace(/\.pdf$/i, ''), href: link('/library/read') + readerQuery(p) }
}))
const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const current = computed(() => files.value.find((f) => f.p === file.value) || null)
const kind = computed(() => (file.value ? fileKind(file.value) : ''))
const SHOW_LIMIT = 8 * 1048576 // larger files: download only
// Keep only the currently open source for the local preview. Re-render both
// ways without another network request or a jump to the top on sign-in.
let source = null
let pending = null
function renderCurrent() {
  const p = file.value
  const base = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : ''
  const resolve = (src) => fileUrl(`${base}${src}`.replace(/(^|\/)\.\//g, '$1'))
  try {
    view.value = renderCodeDocument(p, source, signedIn.value, { ...tools, sanitize, sanitizeMarkdown, resolve }, total)
    state.value = 'ready'
  } catch (error) {
    // Never leave the previous reader's full document visible if a render fails.
    view.value = null
    state.value = 'error'
    console.error('Code rendering:', error)
  }
}
watch(signedIn, (active) => {
  if (active && total !== null && file.value) return open(file.value, { push: false }) // only the preview is here: read the whole file
  if (source !== null && (kind.value === 'notebook' || kind.value === 'code')) renderCurrent()
})
onBeforeUnmount(() => { pending?.abort() })
function promptDownload() {
  if (!lockForm.value) { openLogin('download'); return }
  lockSection.value.scrollIntoView({ block: 'center' })
  lockForm.value.focus()
}

// Rendering libraries, loaded once.
let tools = null
let loadingTools = null
async function loadTools() {
  if (tools) return
  if (!loadingTools) loadingTools = initTools()
  try { await loadingTools } finally { loadingTools = null }
}
async function initTools() {
  const [{ default: MarkdownIt }, { default: katex }, { createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
    import('markdown-it'), import('katex'), import('shiki/core'), import('shiki/engine/javascript'),
  ])
  const shiki = await createHighlighterCore({
    themes: [import('shiki/themes/github-light.mjs')],
    langs: [import('shiki/langs/python.mjs'), import('shiki/langs/yaml.mjs'), import('shiki/langs/json.mjs')],
    engine: createJavaScriptRegexEngine(),
  })
  // HTML in the Markdown is let through and then cleaned by sanitizeMarkdown().
  const md = new MarkdownIt({ html: true, linkify: true })
  const highlight = (code, lang) => (lang === 'text'
    ? `<pre class="cv-pre">${escapeHtml(code)}</pre>`
    : shiki.codeToHtml(code, { lang, theme: 'github-light' }))
  tools = { md, katex, highlight }
}

// Notebook HTML outputs (pandas tables mostly) come from a third party: keep only table markup.
const ALLOWED = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'div', 'span', 'p', 'br', 'b', 'strong', 'i', 'em', 'code', 'pre', 'sub', 'sup'])
function sanitize(input) {
  const doc = new DOMParser().parseFromString(`<div>${input}</div>`, 'text/html')
  const clean = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) continue
      if (child.nodeType !== 1 || !ALLOWED.has(child.tagName.toLowerCase())) {
        if (child.nodeType === 1 && !['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math'].includes(child.tagName.toLowerCase())) {
          clean(child); child.replaceWith(...child.childNodes)
        } else child.remove()
        continue
      }
      for (const attr of [...child.attributes]) if (!['colspan', 'rowspan'].includes(attr.name)) child.removeAttribute(attr.name)
      clean(child)
    }
  }
  const root = doc.body.firstElementChild
  clean(root)
  return root.innerHTML
}

// Markdown cells and READMEs may carry HTML of their own (tables, <font>, <center>, <u>, <img>).
// Kept: structure and emphasis; links and images with safe addresses (relative ones made to
// point at the file copies). Unwrapped, text kept: <font>, <center> and other unknown tags.
// Removed with their content: scripts, styles, frames, forms.
const MD_TAGS = new Set(['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'sub', 'sup', 'code', 'pre',
  'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'a', 'img', 'span', 'div', 'dl', 'dt', 'dd'])
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'link', 'meta', 'base', 'svg', 'math', 'video', 'audio'])
function sanitizeMarkdown(input, resolve) {
  const doc = new DOMParser().parseFromString(`<div>${input}</div>`, 'text/html')
  const safeUrl = (u, { image = false } = {}) => {
    const s = String(u || '').trim()
    if (/^https?:\/\//i.test(s)) return s
    if (image && /^data:image\/(png|jpe?g|gif|webp);/i.test(s)) return s
    if (s.startsWith('#')) return s
    if (s.startsWith('/files/') || s.startsWith(withBase('/files/'))) return s
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//')) return ''
    return s ? resolve(s) : ''
  }
  const clean = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) continue
      if (child.nodeType !== 1) { child.remove(); continue }
      const tag = child.tagName.toLowerCase()
      if (DROP.has(tag)) { child.remove(); continue }
      clean(child)
      if (!MD_TAGS.has(tag)) { child.replaceWith(...child.childNodes); continue }
      for (const attr of [...child.attributes]) {
        const keep = (['th', 'td'].includes(tag) && ['colspan', 'rowspan'].includes(attr.name))
          || (tag === 'a' && attr.name === 'href') || (tag === 'img' && ['src', 'alt', 'width', 'height'].includes(attr.name))
          || (tag === 'span' && attr.name === 'class' && /^(katex|cv-)/.test(attr.value))
        if (!keep) child.removeAttribute(attr.name)
      }
      if (tag === 'a') {
        const href = safeUrl(child.getAttribute('href'))
        if (href) { child.setAttribute('href', href); if (/^https?:/i.test(href)) { child.setAttribute('target', '_blank'); child.setAttribute('rel', 'noopener') } } else child.removeAttribute('href')
      }
      if (tag === 'img') {
        const src = safeUrl(child.getAttribute('src'), { image: true })
        if (src) { child.setAttribute('src', src); child.setAttribute('loading', 'lazy') } else child.remove()
      }
    }
  }
  const root = doc.body.firstElementChild
  clean(root)
  return root.innerHTML
}

async function open(p, { push = true } = {}) {
  pending?.abort()
  const request = new AbortController()
  pending = request
  file.value = p
  view.value = null
  source = null
  total = null
  csv.value = null
  if (push) {
    const q = new URLSearchParams(location.search)
    q.set('f', p)
    history.replaceState(history.state, '', `${location.pathname}?${q.toString().replace(/%2F/g, '/')}`)
  }
  const f = current.value
  const k = fileKind(p)
  if (k === 'image' || k === 'other') { state.value = 'ready'; return }
  if (f && f.s > SHOW_LIMIT) { state.value = 'big'; return }
  state.value = 'loading'
  // 取文件的同时就去加载渲染库，不等文件下完再加载（12-28 提速）
  const toolsReady = k === 'csv' ? null : loadTools()
  toolsReady?.catch(() => {})
  try {
    let text = null
    if (accountMode === 'live' && !signedIn.value && (k === 'notebook' || k === 'code')) {
      const res = await fetch(previewUrl(p), { signal: request.signal })
      if (res.ok) { const preview = await res.json(); text = preview.text; total = preview.total }
    }
    if (text === null) {
      const res = await fetch(fileUrl(p), { signal: request.signal, redirect: 'error' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      text = await res.text()
    }
    if (request.signal.aborted) return
    if (k === 'csv') { csv.value = parseCsv(text, 200); state.value = 'ready'; return }
    await toolsReady
    if (request.signal.aborted) return
    source = text
    renderCurrent()
    if (k !== 'notebook' && k !== 'code') source = null
  } catch (error) {
    if (request.signal.aborted) return
    source = null
    // Not handed out because today's reading is at its most: say so.
    if (signedIn.value) {
      const quota = await askQuota(fileUrl(p))
      if (request.signal.aborted) return
      if (quota?.file?.read === 'read_cap') { readCap.value = quota.read_per_day; state.value = 'readcap'; return }
    }
    console.error('Code page:', error)
    state.value = 'error'
  }
}

onMounted(() => {
  limit.value = limitOf(location.search)
  dropLimit()
  const q = new URLSearchParams(location.search)
  const d = (q.get('d') || '').replace(/\/$/, '')
  if (!lib.hosting) {
    // This build does not serve the files: the main site's code page, or the list.
    location.replace(d ? `${lib.siteOrigin}/library/code${codeQuery(d)}` : link('/library/'))
    return
  }
  dir.value = d
  if (!entry.value) { state.value = 'error'; return }
  document.title = `${entry.value.strategy} · ${t('resources.libReproCode')} | ${document.title.split(' | ').pop()}`
  const want = q.get('f')
  const first = files.value.find((f) => f.p === want) || files.value.find((f) => ['notebook', 'markdown', 'code'].includes(fileKind(f.p))) || files.value[0]
  if (first) open(first.p, { push: false })
})
</script>

<template>
  <div class="content-view">
    <main class="page cv-page" id="main">
      <BackLink :to="link('/library/') + '?code=1'" />
      <template v-if="entry">
        <header class="cv-head">
          <p class="cv-kicker"><i class="cv-dot" aria-hidden="true"></i>{{ t('resources.libReproCode') }}<template v-if="entry.section"> · <span :lang="zhLang(entry.section)">{{ entry.section }}</span></template></p>
          <h1 :lang="zhLang(entry.strategy)">{{ entry.strategy }}</h1>
          <ul v-if="reports.length" class="cv-reports">
            <li v-for="r in reports" :key="r.href">{{ t('resources.cvReport') }}<a :href="r.href" :lang="zhLang(r.title)">{{ r.title }}</a></li>
          </ul>
        </header>

        <div class="cv-layout">
          <nav class="cv-files" :aria-label="t('resources.cvFiles')">
            <p class="cv-files-h">{{ t('resources.cvFilesCount', { n: files.length }) }}</p>
            <ul>
              <li v-for="f in files" :key="f.p">
                <button type="button" :aria-current="f.p === file ? 'true' : undefined" @click="open(f.p)">
                  <span class="cv-fname" :lang="zhLang(f.p)">{{ f.p }}</span><span class="cv-fsize num">{{ sizeText(f.s) }}</span>
                </button>
              </li>
            </ul>
          </nav>

          <section class="cv-view" :aria-label="file">
            <header v-if="file" class="cv-view-head">
              <span class="cv-path" :lang="zhLang(file)">{{ file }}</span>
              <span class="cv-acts">
                <CommentsDrawer button-class="cv-comments" />
                <button v-if="!signedIn" type="button" class="cv-dl" @click="promptDownload">{{ t('auth.downloadLocked') }}</button>
                <FileDownload v-else :url="fileUrl(file)" :name="file.split('/').pop()" btn-class="cv-dl" :reason="limit" />
              </span>
            </header>
            <p v-if="state === 'loading'" class="cv-msg">{{ t('resources.rdLoading') }}</p>
            <p v-else-if="state === 'error'" class="cv-msg">{{ t('resources.cvError') }}</p>
            <p v-else-if="state === 'readcap'" class="cv-msg"><span v-for="(s, i) in t('resources.fqReadCap', { n: readCap }).split(/(?<=。)|(?<=\.)\s+/)" :key="i" class="fq-line">{{ s }}</span> <a :href="link('/contact')">{{ t('resources.fqContact') }}</a></p>
            <p v-else-if="state === 'big'" class="cv-msg">{{ t('resources.cvBig') }}</p>
            <template v-else-if="state === 'ready'">
              <img v-if="kind === 'image'" class="cv-image" :src="fileUrl(file)" :alt="file" />
              <p v-else-if="kind === 'other'" class="cv-msg">{{ t('resources.cvNoPreview') }}</p>
              <div v-else-if="kind === 'csv' && csv" class="cv-csv">
                <table><tbody><tr v-for="(row, i) in csv.rows" :key="i"><component :is="i === 0 ? 'th' : 'td'" v-for="(cell, j) in row" :key="j">{{ cell }}</component></tr></tbody></table>
                <p v-if="csv.more" class="cv-msg">{{ t('resources.cvCsvMore') }}</p>
              </div>
              <div v-else-if="view" class="cv-body" :class="`cv-${kind}`" v-html="view.html"></div>
              <div v-if="cut" ref="lockSection" class="cv-lock">
                <div class="cv-body cv-under" :class="`cv-${kind}`" inert aria-hidden="true" v-html="view.teaser"></div>
                <LoginCover ref="lockForm" :title="cut.kind === 'cells' ? t('auth.gateCellsTitle', { n: cut.n }) : t('auth.gateLinesTitle', { n: cut.n })" :lead="t('auth.gateCodeText')" />
              </div>
            </template>
          </section>
        </div>
      </template>
      <p v-else-if="state === 'error'" class="cv-msg">{{ t('resources.cvMissing') }} <a :href="link('/library/')">{{ t('resources.rdBackReports') }}</a></p>
      <p class="fine">{{ t('resources.cvFine') }}</p>
    </main>
  </div>
</template>

<style>
/* 登录墙样稿：切点后面一小段和登录遮罩叠在同一格里，高度取两者大的那个；后面那段最多露 560px。
   遮罩上沿 56px 从半透明渐变到不透明，毛玻璃和渐变写在同一个元素上（Chrome 里分开写模糊会失效）。 */
.cv-view .cv-lock { display: grid; overflow: hidden; }
.cv-view .cv-lock > * { grid-area: 1 / 1; min-inline-size: 0; }
.cv-view .cv-under { max-block-size: 560px; overflow: hidden; user-select: none;
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 96px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 96px), transparent); } /* 底下淡出，不留一刀切的边 */
.cv-view .cv-lock .login-cover { position: relative; inset: auto; z-index: 1; overflow: visible; padding: 64px 16px 24px; align-items: flex-start;
  -webkit-mask-image: linear-gradient(to bottom, rgb(0 0 0 / 0.45), #000 56px); mask-image: linear-gradient(to bottom, rgb(0 0 0 / 0.45), #000 56px); }
.cv-view .cv-lock .lc-card { margin-block: 0; }
/* 登录墙样稿：文件名右边的「留言」和「下载」 */
.content-view .cv-acts { flex: none; display: inline-flex; align-items: center; gap: 8px; }
.content-view .cv-comments { block-size: 34px; padding-inline: 14px; border: 1px solid var(--control); border-radius: var(--radius); font-size: 0.875rem; font-weight: 600; }
.content-view .cv-comments:hover { border-color: var(--ink); }
@media (max-width: 600px) {
  .content-view .cv-view-head { align-items: flex-start; flex-direction: column; gap: 10px; }
  .content-view .cv-acts { max-inline-size: 100%; flex-wrap: wrap; }
  .content-view .cv-acts > * { padding-inline: 10px; }
}
</style>
