import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { aiCopy, stripLocked, writeAiCopies } from '../ai_copies.mjs'

// The shape of a built radar paper page: head, title, then the parts behind the login wall.
const radar = `<!DOCTYPE html><html lang="zh-CN"><head><title>T</title>
<link rel="canonical" href="https://quant.hfthnu.com/arxiv/paper/2512.00001">
<link rel="modulepreload" href="/assets/app.js">
<script type="application/ld+json">{"@type":"WebPage","isAccessibleForFree":false}</script>
<script type="module" src="/assets/app.js"></script></head>
<body><div id="app"><main><article class="page paper-page">
<h1 class="pp-title">A paper</h1><p class="pp-authors">Ann</p>
<section class="pp-summary iqf-locked"><h2>一句话总结</h2><p>我们写的总结</p></section>
<section class="pp-section iqf-locked-open"><h2>摘要</h2><blockquote>The authors' abstract</blockquote></section>
<section class="pp-section iqf-locked"><h2>要点</h2><dl><div><dt>a</dt><dd><section>nested</section><p>x</p></dd></div></dl></section>
<p class="pp-actions iqf-locked"><a href="/x">打开论文</a></p>
<p class="pp-note iqf-locked">说明</p>
</article></main></div><script>window.__VP_HASH_MAP__={}</script></body></html>`

test('the copy for AI visitors drops the locked parts and keeps the public abstract', () => {
  const page = aiCopy(radar, { lang: 'zh', url: 'https://quant.hfthnu.com/arxiv/paper/2512.00001' })
  assert.doesNotMatch(page, /我们写的总结|要点|nested|打开论文|pp-note/)
  assert.match(page, /The authors' abstract/)
  assert.match(page, /<h1 class="pp-title">A paper<\/h1><p class="pp-authors">Ann<\/p>\n<p class="iqf-ai-note">本页其余内容需登录后阅读/)
  assert.match(page, /<a href="https:\/\/quant\.hfthnu\.com\/arxiv\/paper\/2512\.00001">/)
  // A static page: no scripts or preloads, the structured data stays.
  assert.doesNotMatch(page, /type="module"|modulepreload|__VP_HASH_MAP__/)
  assert.match(page, /application\/ld\+json/)
  assert.match(page, /<\/article><\/main>/)
})

test('only whole elements are removed, nested tags of the same name included', () => {
  const { html, at } = stripLocked('<div>a<div class="x iqf-locked"><div>b</div><div>c</div></div>d<div class="iqf-locked-open">e</div></div>')
  assert.equal(html, '<div>ad<div class="iqf-locked-open">e</div></div>')
  assert.equal(at, 6)
  assert.equal(stripLocked('<p>nothing locked</p>').at, -1)
})

test('English pages get the English note; a page without locked parts gets it after its title', () => {
  const page = aiCopy('<html lang="en-US"><body><main><h1>Reader</h1><div id="pdf"></div></main></body></html>', { lang: 'en', url: 'https://quant.hfthnu.com/en/library/read' })
  assert.match(page, /<h1>Reader<\/h1><p class="iqf-ai-note">The rest of this page is available after signing in/)
})

test('copies are written under __ai/ for locked pages and the reader and code pages only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-copies-'))
  try {
    const put = (path, html) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), html) }
    put('arxiv/paper/2512.00001.html', radar)
    put('library/read.html', '<html lang="zh-CN"><body><main><h1>阅读</h1></main></body></html>')
    put('en/library/code.html', '<html lang="en-US"><body><main><h1>Code</h1></main></body></html>')
    put('arxiv/index.html', '<html><body><main><h1>雷达</h1><p class="iqf-locked-open">open only</p></main></body></html>')
    put('about.html', '<html><body><h1>关于</h1></body></html>')
    assert.equal(writeAiCopies(dir, { localePrefixes: ['en'] }), 3)
    assert.ok(existsSync(join(dir, '__ai/arxiv/paper/2512.00001.html')))
    assert.ok(existsSync(join(dir, '__ai/library/read.html')))
    assert.match(readFileSync(join(dir, '__ai/en/library/code.html'), 'utf8'), /signing in/)
    assert.ok(!existsSync(join(dir, '__ai/arxiv/index.html')))
    assert.ok(!existsSync(join(dir, '__ai/about.html')))
    // Running again does not copy the copies.
    assert.equal(writeAiCopies(dir, { localePrefixes: ['en'] }), 3)
    assert.ok(!existsSync(join(dir, '__ai/__ai')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
