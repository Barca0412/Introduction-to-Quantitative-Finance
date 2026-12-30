// Where a paper page sends its reader next (the authors' other papers, the research areas) and
// the paper's share image (scripts/site/paper_images.mjs). Run with `npm run test:site`.
import test from 'node:test'
import { parse } from 'yaml'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import opentype from 'opentype.js'
import { loadRadar, paperView, pageContents } from '../paper_pages.mjs'
import { drawable, fitTitle, paperSvg, writeImages, imageList } from '../paper_images.mjs'

const TAXONOMY = {
  paper_types: [{ id: 'method', zh: '新方法与模型', en: 'New Methods & Models' }],
  finance_domains: [{ id: 'trading', zh: '交易与执行', en: 'Trading & Execution' }],
  methods: [{ id: 'rl', zh: '强化学习', en: 'Reinforcement Learning' }],
  relevance: { 3: '核心', 2: '主要应用' },
  relevance_en: { 3: 'Core', 2: 'Main Application' },
}

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'paper-next-'))
  const write = (file, value) => { mkdirSync(join(dir, file, '..'), { recursive: true }); writeFileSync(join(dir, file), JSON.stringify(value)) }
  const base = { an: 2, fd: ['trading', 'none'], m: ['rl', 'unknown-method'], pt: 'method', dc: 0, ar: 1, r: 3 }
  const papers = [
    { ...base, id: '2612.00005', t: 'Five', d: '2026-12-05' },
    { ...base, id: '2612.00004', t: 'Four', d: '2026-12-04' },
    { ...base, id: '2612.00003', t: 'Three', d: '2026-12-03' },
    { ...base, id: '2612.00002', t: 'Two', d: '2026-12-02' },
    { ...base, id: '2612.00001', t: 'One', d: '2026-12-01', r: 2 },
  ]
  write('recent/papers-0.json', { papers })
  const ann = { id: 'A1', n: 'Ann Lee', page: 'a1' }
  const bo = { id: 'A2', n: 'Bo Wu', page: 'a2' }
  const cy = { id: 'A3', n: 'Cy Ng', page: '' }
  write('recent/details-0.json', {
    '2612.00005': { au: [cy, bo, ann], ins: [{ n: '同济大学', ne: 'Tongji University', page: 'tj' }, { n: 'Seek Data', page: '' }] },
    '2612.00004': { au: [ann] },
    '2612.00003': { au: [ann, bo] },
    '2612.00002': { au: [ann] },
    '2612.00001': { au: [ann, bo] },
  })
  write('taxonomy.json', TAXONOMY)
  write('manifest.json', { generated_at: '2026-12-05T00:00:00Z', total_papers: 5, latest_published_date: '2026-12-05', taxonomy: { file: 'taxonomy.json' },
    recent: { papers: [{ file: 'recent/papers-0.json' }], details: [{ file: 'recent/details-0.json' }], vectors: [] }, archive: [] })
  return dir
}

test('names link to the radar pages that exist, in the order shown', () => {
  const radar = loadRadar(fixture())
  const view = paperView(radar, radar.papers[0], 'en')
  assert.deepEqual(view.authors, ['Cy Ng', 'Bo Wu', 'Ann Lee'])
  assert.deepEqual(view.authorPages, ['', 'a2', 'a1'])
  assert.deepEqual(view.institutions, ['Tongji University', 'Seek Data'])
  assert.deepEqual(view.institutionPages, ['tj', ''])
})

test("authors' other papers: most prolific first, three each, no paper twice, none without a page", () => {
  const radar = loadRadar(fixture())
  const view = paperView(radar, radar.papers[0], 'zh')
  assert.deepEqual(view.byAuthors.map((g) => [g.name, g.page, g.count, g.papers.map((p) => p.title)]), [
    ['Ann Lee', 'a1', 5, ['Four', 'Three', 'Two']],
    ['Bo Wu', 'a2', 3, ['One']],
  ])
})

test('research areas then methods, with known topic pages only', () => {
  const radar = loadRadar(fixture())
  assert.deepEqual(paperView(radar, radar.papers[0], 'zh').topics.map((t) => [t.id, t.kind, t.name, t.count]), [
    ['trading', 'domain', '交易与执行', 5], ['rl', 'method', '强化学习', 5],
  ])
  assert.deepEqual(paperView(radar, radar.papers[0], 'en').topics.map((t) => t.name), ['Trading & Execution', 'Reinforcement Learning'])
})

test('the next-step lists do not change a page’s last-changed date', () => {
  const contents = pageContents(['en'], fixture(), join(tmpdir(), 'missing-history.json'))
  const page = contents.get('/en/arxiv/paper/2612.00005/')
  assert.ok(page.paper.title)
  assert.equal('byAuthors' in page.paper, false)
  assert.equal('topics' in page.paper, false)
})

test('image text: characters the fonts lack are spelt or dropped', () => {
  const serif = opentype.loadSync(new URL('../og-fonts/SourceSerif4-Semibold.ttf', import.meta.url).pathname)
  assert.equal(drawable(serif, 'Jump‐Diffusions'), 'Jump-Diffusions')
  assert.equal(drawable(serif, '$τ$-Knowledge'), 'tau-Knowledge')
  assert.equal(drawable(serif, '  Café\n prices '), 'Café prices')
})

test('image title: short titles large, long ones smaller, never more than four lines', () => {
  const short = fitTitle('Artificial Intelligence and Finance')
  assert.equal(short.size, 68)
  const long = fitTitle('Benchmarking Multi-Agent LLM Architectures for Financial Document Processing: A Comparative Study of Orchestration Patterns, Cost-Accuracy Tradeoffs and Production Scaling Strategies')
  assert.ok(long.size < 68 && long.lines.length <= 4)
  const huge = fitTitle(Array(60).fill('Reinforcement').join(' '))
  assert.ok(huge.lines.length <= 4 && huge.lines.at(-1).endsWith('…'))
})

test('one image per shown paper; images of papers no longer shown are removed', async () => {
  const dir = fixture()
  const out = mkdtempSync(join(tmpdir(), 'paper-og-'))
  const cache = mkdtempSync(join(tmpdir(), 'paper-og-cache-'))
  writeFileSync(join(out, 'gone.png'), 'old')
  const first = await writeImages({ dir, out, cache })
  assert.deepEqual(first, { written: 5, rendered: 5 })
  assert.deepEqual(readdirSync(out).sort(), ['2612.00001.png', '2612.00002.png', '2612.00003.png', '2612.00004.png', '2612.00005.png'])
  writeFileSync(join(cache, 'unused.png'), 'a drawing no paper uses any more')
  const again = await writeImages({ dir, out, cache })
  assert.deepEqual(again, { written: 5, rendered: 0 })
  assert.equal(readdirSync(cache).length, 5) // the cache travels between deployments: it must not grow for ever
  assert.ok(existsSync(join(out, '2612.00005.png')))
  const svg = paperSvg(imageList(dir)[0].paper)
  assert.match(svg, /^<svg [^>]*width="1200" height="630"/)
  assert.doesNotMatch(svg, /<text/) // outlines only: no font is needed to draw it
})

test('arXiv papers open in the site reader; others keep their own PDF link; the reader counts as a PDF opened', async () => {
  const { paperReaderPath, arxivPdfUrl } = await import('../../../docs/.vitepress/theme/components/radar/paperLinks.mjs')
  assert.equal(paperReaderPath('2612.16415'), '/arxiv/read?id=2612.16415')
  assert.equal(paperReaderPath('2612.16415v2', 'en'), '/en/arxiv/read?id=2612.16415v2')
  assert.equal(paperReaderPath('nber:w36164'), '')
  assert.equal(paperReaderPath('doi:10.1145/1'), '')
  assert.equal(arxivPdfUrl('2612.16415'), 'https://arxiv.org/pdf/2612.16415')
  const { classifyLink } = await import('../../../docs/.vitepress/theme/analytics.js')
  const origin = 'https://quant.hfthnu.com'
  assert.deepEqual(classifyLink('/en/arxiv/read?id=2612.16415', origin), ['pdf-open', { file: '2612.16415.pdf' }])
  assert.deepEqual(classifyLink('/Introduction-to-Quantitative-Finance/arxiv/read?id=2612.16415', origin), ['pdf-open', { file: '2612.16415.pdf' }])
  assert.deepEqual(classifyLink('https://arxiv.org/pdf/2612.16415.pdf', origin), ['pdf-open', { file: '2612.16415.pdf' }])
  assert.equal(classifyLink('/arxiv/read', origin), null)
  // other files the site serves are downloads (12-30); PDFs stay pdf-open
  assert.deepEqual(classifyLink('/files/journals/jryj/2025-01/data.zip', origin), ['file-download', { file: 'data.zip', ext: 'zip' }])
  assert.deepEqual(classifyLink('/files/library/code/README', origin), ['file-download', { file: 'README', ext: 'none' }])
  assert.deepEqual(classifyLink('/files/library/x.pdf', origin)[0], 'pdf-open')
})

test('analytics: the part of the site, and how many results a search found', async () => {
  const { areaOf, resultBand } = await import('../../../docs/.vitepress/theme/analytics.js')
  assert.equal(areaOf('/library/scholars/'), 'library/scholars')
  assert.equal(areaOf('/en/arxiv/papers'), 'arxiv/papers')
  assert.equal(areaOf('/en/'), 'home')
  assert.equal(areaOf('/capital/'), 'capital')
  assert.deepEqual(['0', '3', '25', '', null].map(resultBand), ['0', '1-9', '10+', 'unknown', 'unknown'])
})

test('reader tracking: load bands, marks once each, abandon and exit', async () => {
  const { createReadTracker, loadBand, progressPct } = await import('../../../docs/.vitepress/theme/components/library/readerTracking.mjs')
  assert.equal(loadBand(900), '<2s')
  assert.equal(loadBand(7000), '5-15s')
  assert.equal(loadBand(90000), '>60s')
  assert.equal(progressPct(1, 11), 0)
  assert.equal(progressPct(11, 11), 100)
  assert.equal(progressPct(1, 1), 0)

  let clock = 0
  const sent = []
  const r = createReadTracker({ file: '2612.16415.pdf', from: 'arxiv', track: (n, d) => { if (n !== 'reader-pages') sent.push([n, d]) }, now: () => clock })
  r.page(5) // before the PDF is on screen: ignored
  clock = 3200
  r.ready(11)
  for (const p of [2, 4, 3, 6, 6, 9, 11, 11]) r.page(p)
  for (let i = 0; i < 130; i++) r.tick(1)
  r.exit('source')
  r.exit('source')
  r.exit('back')
  r.tick(600)
  r.leave()
  assert.deepEqual(sent.map(([n, d]) => [n, d.pct ?? d.t ?? d.load ?? d.via]), [
    ['reader-ready', '2-5s'],
    ['reader-progress', 25], ['reader-progress', 50], ['reader-progress', 75], ['reader-progress', 100],
    ['reader-time', '30s'], ['reader-time', '2m'],
    ['reader-exit', 'source'], ['reader-exit', 'back'],
  ])
  assert.ok(sent.every(([, d]) => d.file === '2612.16415.pdf' && d.from === 'arxiv'))

  const gone = []
  const a = createReadTracker({ file: 'x.pdf', from: 'site', track: (n, d) => gone.push([n, d]), now: () => clock })
  clock += 20000
  a.leave()
  a.leave()
  assert.deepEqual(gone, [['reader-abandon', { file: 'x.pdf', from: 'site', waited: '15-60s' }]])

  const back = []
  const b = createReadTracker({ file: 'y.pdf', from: 'arxiv', track: (n, d) => back.push(n), now: () => clock })
  b.exit('back')
  const failed = []
  const c = createReadTracker({ file: 'z.pdf', from: 'arxiv', track: (n) => failed.push(n), now: () => clock })
  c.error()
  c.leave()
  assert.deepEqual([back, failed], [['reader-abandon'], ['reader-error']])
})

test('reader tracking: the source can change once the site copy fails', async () => {
  const { createReadTracker } = await import('../../../docs/.vitepress/theme/components/library/readerTracking.mjs')
  const sent = []
  const r = createReadTracker({ file: '2201.07998', from: 'copy', track: (n, d) => sent.push([n, d]), now: () => 0 })
  r.setFrom('arxiv')
  r.ready(10)
  assert.equal(sent[0][0], 'reader-ready')
  assert.equal(sent[0][1].from, 'arxiv')
})

test('reader tracking: every page turned to, in order, with the seconds on it', async () => {
  const { createReadTracker } = await import('../../../docs/.vitepress/theme/components/library/readerTracking.mjs')
  const make = (file) => {
    const sent = []
    const r = createReadTracker({ file, from: 'arxiv', view: 'abc', track: (n, d) => { if (n === 'reader-pages') sent.push(d) }, now: () => 0 })
    const stay = (page, s) => { r.page(page); for (let i = 0; i < s; i++) r.tick(1) }
    return { r, sent, stay }
  }
  const a = make('a.pdf')
  a.r.ready(20)
  a.stay(1, 10); a.stay(2, 0); a.stay(3, 20); a.stay(2, 5) // page 2 passed at once, then turned back to
  a.r.flush() // to the background, in the middle of page 2
  a.r.flush() // nothing new: nothing sent
  a.stay(2, 1); a.stay(4, 3)
  a.r.exit('back')
  assert.deepEqual(a.sent.map(({ view, seq, trail, secs }) => [view, seq, trail, secs]), [
    ['abc', 1, '1:10 2:0 3:20 2:5', 35],
    ['abc', 2, '2:1 4:3', 4],
  ])
  const long = make('b.pdf')
  long.r.ready(300)
  for (let p = 1; p <= 300; p++) long.stay(p, p % 3)
  long.r.leave()
  assert.ok(long.sent.every((d) => d.trail.length <= 500))
  // a page that was in view when a line was sent goes on in the next one
  const order = long.sent.map((d) => d.trail).join(' ').split(' ').map((s) => Number(s.split(':')[0]))
  assert.deepEqual(order.filter((p, i) => p !== order[i - 1]), Array.from({ length: 300 }, (_, i) => i + 1))
  assert.equal(long.sent.reduce((n, d) => n + d.secs, 0), 300)
  const none = make('c.pdf')
  none.r.ready(9)
  none.r.leave()
  assert.deepEqual(none.sent, [])
})

test('the workflow keeps the paper images between builds, after npm ci has emptied node_modules', () => {
  const { steps } = parse(readFileSync(new URL('../../../.github/workflows/deploy-site.yml', import.meta.url), 'utf8')).jobs.build
  const at = (find) => steps.findIndex(find)
  const cache = at((s) => s.with?.path === 'node_modules/.cache/paper-og')
  assert.ok(cache > at((s) => /npm ci/.test(s.run || '')) && cache > at((s) => /arxiv:site-data/.test(s.run || '')))
  assert.ok(cache < at((s) => /docs:build:dual/.test(s.run || '')))
  assert.equal(steps[cache].with['restore-keys'], 'paper-og-')
})
