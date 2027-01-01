import test from 'node:test'
import assert from 'node:assert/strict'
import { parseReport, cnNumber, seriesNumber } from '../../../docs/.vitepress/theme/reportMeta.mjs'
import { reportCatalog } from '../../../docs/.vitepress/theme/library.data.js'

test('report file names: date, broker and a clean title', () => {
  assert.deepEqual(parseReport('2016-07-20_海通证券_选股因子系列研究（十三）：因子大讲坛'),
    { title: '选股因子系列研究（十三）：因子大讲坛', date: '2016-07-20', year: 2016, broker: '海通证券', seq: 13 })
  assert.equal(parseReport('择时-20190927-华泰证券-华泰金工量化择时系列：波动率与换手率构造牛熊指标').date, '2019-09-27')
  const trailing = parseReport('【华泰金工】指数增强方法汇总及实例20180531')
  assert.deepEqual([trailing.title, trailing.date, trailing.broker], ['指数增强方法汇总及实例', '2018-05-31', '华泰证券'])
  assert.equal(parseReport('华福证券-市场情绪指标专题（五）：行业指数顶部和底部信号-230302').date, '2023-03-02')
  assert.equal(parseReport('华泰证券-华泰人工智能系列之10：宏观周期指标应用于随机森林选股').title, '华泰人工智能系列之10：宏观周期指标应用于随机森林选股')
  // No broker in the name: '' unless the folder belongs to one broker.
  assert.equal(parseReport('另类交易策略系列之三：多项式拟合的股指期货趋势交易(LPTT)策略', '另类交易策略系列').broker, '')
  assert.equal(parseReport('1_选股因子研究系列（一）——A股市场的动量反转效应研究', '海通报告').broker, '海通证券')
  assert.equal(parseReport('1_选股因子研究系列（一）——A股市场的动量反转效应研究').title, '选股因子研究系列（一）——A股市场的动量反转效应研究')
})

test('series numbers in Chinese and Arabic numerals', () => {
  assert.equal(cnNumber('二十三'), 23)
  assert.equal(cnNumber('九十一'), 91)
  assert.equal(cnNumber('十'), 10)
  assert.equal(seriesNumber('华泰人工智能系列之32：AlphaNet'), 32)
  assert.equal(seriesNumber('“拾穗”多因子系列报告（第19期）'), 19)
  assert.equal(seriesNumber('量化前景'), 0)
})

test('the report catalog covers every report and keeps the old group anchors', () => {
  const { groups, items } = reportCatalog()
  assert.equal(items.length, groups.reduce((n, g) => n + g.count, 0))
  assert.ok(groups.some((g) => g.id === '海通报告'))
  // Committed reports link to GitHub, those kept outside Git to the main site's reader.
  for (const it of items) assert.match(it.u, /^https:\/\/(github\.com\/.+\.pdf|quant\.hfthnu\.com\/library\/read\?f=.+\.pdf)$/)
})

test('code page rendering: notebooks, formulas, CSV', async () => {
  const { renderNotebook, renderMarkdown, parseCsv, fileKind } = await import('../../../docs/.vitepress/theme/components/library/codeRender.mjs')
  const MarkdownIt = (await import('markdown-it')).default
  const katex = (await import('katex')).default
  const md = new MarkdownIt({ html: false })
  // Formulas are typeset, and `_` inside them is not read as emphasis.
  const m = renderMarkdown('设 $a_i$ 和 $b_i$', { md, katex })
  assert.equal((m.match(/class="katex"/g) || []).length, 2)
  assert.doesNotMatch(m, /<em>/)
  // Relative images point at the file copies; raw HTML in Markdown is not passed through.
  assert.match(renderMarkdown('![x](img/a.png)<script>x</script>', { md, katex, resolve: (s) => `/files/${s}` }), /src="\/files\/img\/a.png"[\s\S]*&lt;script&gt;/)
  // Pictures left on the author's own computer are dropped, not requested under /files/.
  const local = renderMarkdown('![a](C:\\Users\\X\\Typora\\a.png)\n\n![b](D:/Downloads/b.png)\n\n![c](file:///tmp/c.png)\n\n![d](/Users/x/d.png)\n\n![e](img/e.png)', { md, katex, resolve: (s) => `/files/${s}` })
  assert.equal((local.match(/<img/g) || []).length, 1)
  assert.match(local, /src="\/files\/img\/e.png"/)
  const nb = { cells: [
    { cell_type: 'markdown', source: ['# 标题'] },
    { cell_type: 'code', execution_count: 1, source: 'print(1)', outputs: [
      { output_type: 'stream', text: ['1\n'] },
      { output_type: 'display_data', data: { 'image/png': 'iVBORw0KGgo=', 'text/plain': '<Figure>' } },
      { output_type: 'execute_result', data: { 'text/html': '<table><tr><td onclick="x()">1</td></tr></table>', 'text/plain': 'x' } },
    ] },
  ] }
  const html = renderNotebook(nb, { md, katex, highlight: (s) => `<pre>${s}</pre>`, sanitize: (h) => h.replace(/ onclick="[^"]*"/, ''), resolve: (s) => s })
  assert.match(html, /<h1>标题<\/h1>/)
  assert.match(html, /\[1\]/)
  assert.match(html, /data:image\/png;base64,iVBORw0KGgo=/)
  assert.doesNotMatch(html, /onclick/)
  assert.deepEqual(parseCsv('a,b\n1,"x,y"').rows, [['a', 'b'], ['1', 'x,y']])
  assert.equal(fileKind('x/RSRS.ipynb'), 'notebook')
  assert.equal(fileKind('x/data.parquet'), 'other')
})

test('code preview preserves notebook layout and restores the same public excerpt on logout', async () => {
  const { renderCodeDocument } = await import('../../../docs/.vitepress/theme/components/library/codeRender.mjs')
  const MarkdownIt = (await import('markdown-it')).default
  const tools = { md: new MarkdownIt(), highlight: (s) => `<pre>${s}</pre>` }
  const code = source => ({ cell_type: 'code', source })
  const cells = [
    { cell_type: 'markdown', source: '# Intro' }, code('  '), code(['first']),
    { ...code(''), outputs: [{ output_type: 'stream', text: 'second' }] },
    { cell_type: 'markdown', source: 'More' }, code('third'), code('fourth'), code('fifth'),
  ]
  const text = JSON.stringify({ cells })
  const show = signedIn => renderCodeDocument('demo.ipynb', text, signedIn, tools)
  const guest = show(false)
  assert.deepEqual(guest.cut, { kind: 'cells', n: 3 })
  assert.match(guest.html, /<h1>Intro<\/h1>[\s\S]*first[\s\S]*second/)
  assert.doesNotMatch(guest.html, /More|third|fourth|fifth/)
  assert.match(guest.teaser, /More[\s\S]*third[\s\S]*fourth/)
  assert.doesNotMatch(guest.teaser, /fifth/)
  const full = show(true)
  assert.equal(full.cut, null)
  assert.equal(full.teaser, '')
  assert.equal(full.html.match(/class="cv-cell"/g).length, 5)
  assert.doesNotMatch(full.html, /cell_type/)
  assert.deepEqual(show(false), guest)
  const short = renderCodeDocument('demo.ipynb', JSON.stringify({ cells: cells.slice(0, 4) }), false, tools)
  assert.equal(short.cut, null)
  assert.equal(short.html, guest.html)
})

test('script limits count real lines and keep highlighting and Markdown intact', async () => {
  const { renderCodeDocument } = await import('../../../docs/.vitepress/theme/components/library/codeRender.mjs')
  const MarkdownIt = (await import('markdown-it')).default
  const tools = { md: new MarkdownIt(), highlight: (s, lang) => `<pre class="${lang}">${s}</pre>` }
  const script = (n) => Array.from({ length: n }, (_, i) => `print(${i+1})\r\n`).join('')
  const show = (n, signedIn = false) => renderCodeDocument('demo.py', script(n), signedIn, tools)
  assert.equal(show(30).cut, null)
  assert.match(show(30).html, /class="python"/)
  assert.deepEqual(show(31).cut, { kind: 'lines', n: 1 })
  assert.doesNotMatch(show(31).html, /print\(31\)/)
  assert.match(show(31).teaser, /print\(31\)/)
  assert.doesNotMatch(show(71).teaser, /print\(71\)/)
  assert.match(show(71, true).html, /class="python"[\s\S]*print\(71\)/)
  assert.match(renderCodeDocument('README.md', '# Hello', false, tools).html, /<h1>Hello<\/h1>/)
  assert.match(renderCodeDocument('notes.txt', '<note>', false, tools).html, /&lt;note&gt;/)
})
