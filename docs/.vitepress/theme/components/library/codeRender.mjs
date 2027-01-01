// Turning a reproduction-code file into HTML for the code page (CodeViewer.vue): Jupyter
// notebooks, Markdown with formulas, CSV previews. Pure functions; the libraries (markdown-it,
// KaTeX, Shiki) and the HTML sanitizer are passed in, so tests run in Node.

const ext = (path) => (String(path).match(/\.([^./]+)$/)?.[1] || '').toLowerCase()

/** How a file is shown: notebook | markdown | code | text | csv | image | other. */
export function fileKind(path) {
  const e = ext(path)
  if (e === 'ipynb') return 'notebook'
  if (e === 'md') return 'markdown'
  if (['py', 'yaml', 'yml', 'json'].includes(e)) return 'code'
  if (['txt', 'log', 'example', 'gitignore', 'cfg', 'ini', 'toml', 'sh'].includes(e) || /(^|\/)\.gitignore$/.test(path) || /,py$/.test(path)) return 'text'
  if (e === 'csv') return 'csv'
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(e)) return 'image'
  return 'other'
}

/** Shiki language for a code file. */
export const codeLang = (path) => ({ py: 'python', yaml: 'yaml', yml: 'yaml', json: 'json' })[ext(path)] || 'text'

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const stripAnsi = (s) => String(s).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
const joined = (v) => (Array.isArray(v) ? v.join('') : String(v ?? ''))

// Images that point at the author's own computer (C:\Users\…\Typora\…, D:\Downloads\…, file:, /Users/…):
// the picture never came with the code, so it is left out instead of being looked for under /files/
// (2026-12-31: 23 requests for such paths, all 404).
const LOCAL_IMAGE = /^(?:[a-z]:(?:\\|\/|%5c)|file:|\\\\|%5c%5c|\/(?:Users|home)\/)/i

/**
 * Markdown with $…$ and $$…$$ formulas: formulas are set aside before markdown-it (so `a_i` is not
 * read as emphasis) and typeset with KaTeX afterwards. `resolve(src)` maps relative image paths.
 * Notebooks often mix HTML into their Markdown (tables, <font>, <center>): with an `md` that
 * passes HTML through, give `sanitize(html, resolve)`, which runs before the formulas go back in.
 */
export function renderMarkdown(text, { md, katex, resolve = (s) => s, sanitize = null }) {
  const math = []
  const keep = (tex, display) => { math.push([tex, display]); return `\uE000M${math.length - 1}\uE000` }
  const source = String(text)
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => keep(tex, true))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => keep(tex, true))
    .replace(/(^|[^\\$])\$([^\n$]+?)\$/g, (_, pre, tex) => pre + keep(tex, false))
  const env = {}
  const tokens = md.parse(source, env)
  for (const token of tokens) {
    for (const child of token.children || []) {
      if (child.type === 'image') {
        const src = child.attrGet('src') || ''
        if (LOCAL_IMAGE.test(src)) { child.type = 'text'; child.content = ''; child.children = null; continue }
        if (!/^(https?:|data:)/i.test(src)) child.attrSet('src', resolve(src))
      }
    }
  }
  const html = md.renderer.render(tokens, md.options, env)
  return (sanitize ? sanitize(html, resolve) : html).replace(/\uE000M(\d+)\uE000/g, (_, i) => {
    const [tex, display] = math[Number(i)]
    return katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html' })
  })
}

function outputHtml(out, { sanitize }) {
  if (out.output_type === 'stream') return `<pre class="cv-out">${escapeHtml(stripAnsi(joined(out.text)))}</pre>`
  if (out.output_type === 'error') return `<pre class="cv-out cv-err">${escapeHtml(stripAnsi([`${out.ename}: ${out.evalue}`, ...(out.traceback || [])].join('\n')))}</pre>`
  const data = out.data || {}
  for (const type of ['image/png', 'image/jpeg', 'image/gif']) {
    if (data[type]) return `<img class="cv-img" alt="" loading="lazy" src="data:${type};base64,${joined(data[type]).replace(/\s/g, '')}">`
  }
  if (data['image/svg+xml']) return `<img class="cv-img" alt="" loading="lazy" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(joined(data['image/svg+xml']))}">`
  if (data['text/html']) {
    const html = sanitize(joined(data['text/html']))
    if (html.trim()) return `<div class="cv-html">${html}</div>`
  }
  if (data['text/markdown']) return `<pre class="cv-out">${escapeHtml(joined(data['text/markdown']))}</pre>`
  if (data['text/plain']) return `<pre class="cv-out">${escapeHtml(stripAnsi(joined(data['text/plain'])))}</pre>`
  return ''
}

/** A Jupyter notebook (nbformat 4) as HTML: Markdown cells, highlighted code, its outputs. */
export function renderNotebook(nb, { md, katex, highlight, sanitize, sanitizeMarkdown = null, resolve }) {
  const lang = nb?.metadata?.kernelspec?.language || nb?.metadata?.language_info?.name || 'python'
  return (nb.cells || []).map((cell) => {
    const src = joined(cell.source)
    if (cell.cell_type === 'markdown') return `<section class="cv-md prose">${renderMarkdown(src, { md, katex, resolve, sanitize: sanitizeMarkdown })}</section>`
    if (cell.cell_type === 'code') {
      if (!src.trim() && !(cell.outputs || []).length) return ''
      const n = cell.execution_count ? `<span class="cv-n">[${cell.execution_count}]</span>` : ''
      const outs = (cell.outputs || []).map((o) => outputHtml(o, { sanitize })).join('')
      return `<section class="cv-cell">${n}${src.trim() ? highlight(src, lang === 'python' ? 'python' : 'text') : ''}${outs ? `<div class="cv-outs">${outs}</div>` : ''}</section>`
    }
    return src.trim() ? `<pre class="cv-out">${escapeHtml(src)}</pre>` : ''
  }).join('\n')
}

// The public excerpt and the small sample behind the login form are rendered
// independently. An absent sample must never replace formatted HTML with source.
// `total`: the whole file's code cells (notebook) or lines (code) when `text` is only the server's preview of it.
export function renderCodeDocument(path, text, signedIn, tools, total = null) {
  const kind = fileKind(path)
  const full = (html) => ({ html, teaser: '', cut: null })
  if (kind === 'notebook') {
    const nb = JSON.parse(text)
    const cells = nb.cells || []
    const render = (part) => renderNotebook({ ...nb, cells: part }, tools)
    if (signedIn) return full(render(cells))
    const code = []
    cells.forEach((cell, i) => {
      if (cell.cell_type === 'code' && (joined(cell.source).trim() || cell.outputs?.length)) code.push(i)
    })
    const free = 2
    const count = total ?? code.length
    if (count <= free) return full(render(cells))
    const end = code[free - 1] + 1
    const sampleEnd = code[Math.min(free + 2, code.length) - 1] + 1
    return { html: render(cells.slice(0, end)), teaser: render(cells.slice(end, sampleEnd)),
      cut: { kind: 'cells', n: count - free } }
  }
  if (kind === 'code') {
    const highlight = (s) => tools.highlight(s, codeLang(path))
    if (signedIn) return full(highlight(text))
    // A final line terminator is not an extra line of code.
    const lines = text.replace(/\r?\n$/, '').split(/\r?\n/)
    const free = 30
    const count = total ?? lines.length
    if (count <= free) return full(highlight(text))
    return { html: highlight(lines.slice(0, free).join('\n')), teaser: highlight(lines.slice(free, free + 40).join('\n')),
      cut: { kind: 'lines', n: count - free } }
  }
  if (kind === 'markdown') {
    const html = renderMarkdown(text, { ...tools, sanitize: tools.sanitizeMarkdown })
    return full(`<div class="cv-md prose">${html}</div>`)
  }
  return full(`<pre class="cv-pre">${escapeHtml(text)}</pre>`)
}

/** The first `limit` rows of a CSV file: { rows, more } (quoted fields with commas understood). */
export function parseCsv(text, limit = 200) {
  const rows = []
  let row = [], field = '', quoted = false
  const s = String(text).replace(/^﻿/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++ } else if (c === '"') quoted = false; else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
      if (rows.length > limit) return { rows: rows.slice(0, limit), more: true }
    } else field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return { rows: rows.slice(0, limit), more: rows.length > limit }
}
