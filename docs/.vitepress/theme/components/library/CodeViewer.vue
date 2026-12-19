<script setup>
// /library/code?d=<reproduction-code folder>[&f=<file in it>]: one strategy's reproduction code,
// read on the site. Left: its files. Right: the open file: Jupyter notebooks with their outputs
// and formulas, Python and YAML highlighted, Markdown, a CSV preview, images; anything else can be
// downloaded. The files are the server's copies under /files/ (scripts/site/library_files.mjs).
// Rendering libraries (markdown-it, KaTeX, Shiki) load only in the browser, on first use.
import { computed, onMounted, ref, shallowRef } from 'vue'
import { withBase } from 'vitepress'
import 'katex/dist/katex.min.css'
import { data as lib } from '../../library.data.js'
import { data as reportIndex } from '../../libraryReports.data.js'
import { data as codeIndex } from '../../libraryCode.data.js'
import { useI18n } from '../../i18n/index.js'
import { codeQuery, filesHref, readerQuery } from '../../../../../scripts/site/library_files.mjs'
import { codeLang, escapeHtml, fileKind, parseCsv, renderMarkdown, renderNotebook } from './codeRender.mjs'
import './code.css'

const { t, link, isZh } = useI18n()
const dir = ref('')
const entry = computed(() => codeIndex.find((c) => c.dir === dir.value) || null)
const file = ref('')
const state = ref('idle') // idle | loading | ready | error | big
const html = ref('')
const csv = shallowRef(null)
const zhLang = (text) => (!isZh.value && /[㐀-鿿]/.test(text) ? 'zh' : undefined)

// Files: notebooks first, then READMEs, then the rest; top-level files before those in subfolders
// (an "old version" folder comes after the current notebook).
const rank = (p) => (/\.ipynb$/i.test(p) ? 0 : /(^|\/)readme\.md$/i.test(p) ? 1 : 2)
const depth = (p) => p.split('/').length
const files = computed(() => (entry.value?.files || []).slice().sort((a, b) => rank(a.p) - rank(b.p) || depth(a.p) - depth(b.p) || a.p.localeCompare(b.p, 'zh-CN')))
const fileUrl = (p) => withBase(filesHref(`${dir.value}/${p}`, '/'))
const reports = computed(() => (entry.value?.reports || []).map((p) => {
  const it = reportIndex.items.find((x) => x.p === p)
  return { title: it ? it.t : p.split('/').pop().replace(/\.pdf$/i, ''), href: link('/library/read') + readerQuery(p) }
}))
const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const current = computed(() => files.value.find((f) => f.p === file.value) || null)
const kind = computed(() => (file.value ? fileKind(file.value) : ''))
const SHOW_LIMIT = 8 * 1048576 // larger files: download only

// Rendering libraries, loaded once.
let tools = null
async function loadTools() {
  if (tools) return tools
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
  return tools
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
  file.value = p
  html.value = ''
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
  try {
    const res = await fetch(fileUrl(p))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = await res.text()
    if (file.value !== p) return // another file was picked meanwhile
    if (k === 'csv') { csv.value = parseCsv(text, 200); state.value = 'ready'; return }
    const { md, katex, highlight } = await loadTools()
    const base = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : ''
    const resolve = (src) => fileUrl(`${base}${src}`.replace(/(^|\/)\.\//g, '$1'))
    if (k === 'notebook') html.value = renderNotebook(JSON.parse(text), { md, katex, highlight, sanitize, sanitizeMarkdown, resolve })
    else if (k === 'markdown') html.value = `<div class="cv-md prose">${renderMarkdown(text, { md, katex, resolve, sanitize: sanitizeMarkdown })}</div>`
    else if (k === 'code') html.value = highlight(text, codeLang(p))
    else html.value = `<pre class="cv-pre">${escapeHtml(text)}</pre>`
    state.value = 'ready'
  } catch (error) {
    console.error('Code page:', error)
    if (file.value === p) state.value = 'error'
  }
}

onMounted(() => {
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
      <nav class="crumbs" :aria-label="t('site.crumbsLabel')">
        <a :href="link('/library/')">{{ t('site.navLibrary') }}</a>
      </nav>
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
              <a class="cv-dl" :href="fileUrl(file)" :download="file.split('/').pop()">{{ t('resources.rdDownload') }}</a>
            </header>
            <p v-if="state === 'loading'" class="cv-msg">{{ t('resources.rdLoading') }}</p>
            <p v-else-if="state === 'error'" class="cv-msg">{{ t('resources.cvError') }}</p>
            <p v-else-if="state === 'big'" class="cv-msg">{{ t('resources.cvBig') }}</p>
            <template v-else-if="state === 'ready'">
              <img v-if="kind === 'image'" class="cv-image" :src="fileUrl(file)" :alt="file" />
              <p v-else-if="kind === 'other'" class="cv-msg">{{ t('resources.cvNoPreview') }}</p>
              <div v-else-if="kind === 'csv' && csv" class="cv-csv">
                <table><tbody><tr v-for="(row, i) in csv.rows" :key="i"><component :is="i === 0 ? 'th' : 'td'" v-for="(cell, j) in row" :key="j">{{ cell }}</component></tr></tbody></table>
                <p v-if="csv.more" class="cv-msg">{{ t('resources.cvCsvMore') }}</p>
              </div>
              <div v-else class="cv-body" :class="`cv-${kind}`" v-html="html"></div>
            </template>
          </section>
        </div>
      </template>
      <p v-else-if="state === 'error'" class="cv-msg">{{ t('resources.cvMissing') }} <a :href="link('/library/')">{{ t('resources.rdBackReports') }}</a></p>
      <p class="fine">{{ t('resources.cvFine') }}</p>
    </main>
  </div>
</template>
