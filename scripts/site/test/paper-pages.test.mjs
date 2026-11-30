// Static paper pages (scripts/site/paper_pages.mjs, docs/<lang>/arxiv/paper/[id]/) and
// their addresses (theme/components/radar/paperLinks.mjs). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { paperSlug, paperSitePath, paperSlugOfPath } from '../../../docs/.vitepress/theme/components/radar/paperLinks.mjs'
import { paperRoutes, paperIndex, radarSnapshot, clip } from '../paper_pages.mjs'
import { pageIn } from '../../../docs/.vitepress/locales.mjs'

const TAXONOMY = {
  paper_types: [{ id: 'method', zh: '新方法与模型', en: 'New methods & models' }],
  task_types: [{ id: 'forecasting', zh: '预测', en: 'Forecasting' }],
  finance_domains: [{ id: 'asset-pricing', zh: '资产定价与因子', en: 'Asset pricing & factors' }],
  methods: [{ id: 'llm', zh: '大模型与语言模型', en: 'LLMs & language models' }],
  data_markets: [{ id: 'a-share', zh: 'A股', en: 'China A-shares' }],
  relevance: { 3: '核心', 2: '主要应用' },
  relevance_en: { 3: 'Core', 2: 'Main application' },
}

/** A small site-data folder in the shape build_site_data.py writes. */
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'paper-pages-'))
  const write = (file, value) => { mkdirSync(join(dir, file, '..'), { recursive: true }); writeFileSync(join(dir, file), typeof value === 'string' ? value : JSON.stringify(value)) }
  const base = { an: 2, fd: ['asset-pricing'], tt: ['forecasting'], m: ['llm'], pt: 'method', dc: 0 }
  write('recent/papers-0.json', { papers: [
    { ...base, id: '2611.00001', t: 'Paper One', a: ['Ann Lee', 'Bo Wu'], d: '2026-11-30', r: 3, ar: 1, u: 'https://arxiv.org/abs/2611.00001', p: 'https://arxiv.org/pdf/2611.00001', tl: '第一篇的中文总结。', te: 'An English summary of paper one.' },
    { ...base, id: 'nber:w34861', t: 'Paper Two', a: ['Cy Ng'], an: 1, d: '2026-11-29', r: 2, ar: 0, u: 'https://www.nber.org/papers/w34861', tl: '第二篇的中文总结。', v: { n: 'NBER Working Paper', k: 'working-paper' } },
    { ...base, id: 'doi:10.1145/3773966.3785511', t: 'Paper Three', a: ['Di Xu'], an: 1, d: '2026-11-28', r: 2, ar: 0, u: 'https://doi.org/10.1145/3773966.3785511', tl: '第三篇。' },
  ] })
  write('recent/details-0.json', {
    '2611.00001': { pz: { problem: '问题。', method: '方法。', result: '结果。', limitation: '局限。' },
      pe: { problem: 'The problem.', method: 'The method.', result: 'Not stated in the abstract', limitation: 'Not stated in the abstract.' },
      ins: [{ n: '同济大学', ne: 'Tongji University' }], au: [{ n: 'Ann Lee' }, { n: 'Bo Wu' }] },
  })
  // Three 2-d vectors: paper one is closest to paper three.
  write('recent/vectors-0.json', { ids: ['2611.00001', 'nber:w34861', 'doi:10.1145/3773966.3785511'], scales: [1, 1, 1] })
  writeFileSync(join(dir, 'recent/vectors-0.i8'), Buffer.from(Int8Array.from([10, 0, 0, 10, 9, 1]).buffer))
  write('taxonomy.json', TAXONOMY)
  write('stats.json', { summary: { core_papers: 1 } })
  write('manifest.json', {
    generated_at: '2026-11-30T14:12:45+00:00', total_papers: 3, latest_published_date: '2026-11-30', english: { papers: 1 },
    embedding: { dimension: 2 }, taxonomy: { file: 'taxonomy.json' },
    recent: { papers: [{ file: 'recent/papers-0.json' }], details: [{ file: 'recent/details-0.json' }], vectors: [{ bin: { file: 'recent/vectors-0.i8' }, index: { file: 'recent/vectors-0.json' } }] },
    archive: [],
  })
  return dir
}

test('paper addresses: arXiv ids stay readable, others lose their colons and slashes', () => {
  assert.equal(paperSlug('2611.34858'), '2611.34858')
  assert.equal(paperSlug('nber:w34861'), 'nber-w34861')
  assert.equal(paperSlug('doi:10.1145/3773966.3785511'), 'doi-10.1145-3773966.3785511')
  assert.equal(paperSitePath('2611.34858', 'zh'), '/arxiv/paper/2611.34858/')
  assert.equal(paperSitePath('nber:w34861', 'en'), '/en/arxiv/paper/nber-w34861/')
  assert.equal(paperSlugOfPath('arxiv/paper/2611.34858/'), '2611.34858')
  assert.equal(paperSlugOfPath('/arxiv/paper/2611.34858/index.md'), '2611.34858')
  assert.equal(paperSlugOfPath('arxiv/paper/[id]/index.md'), '')
  assert.equal(paperSlugOfPath('/arxiv/papers'), '')
})

test('a paper page exists in every language, so the language switch keeps the paper', () => {
  const pages = { zh: ['/', '/arxiv/papers'], en: ['/'] }
  assert.deepEqual(pageIn('/arxiv/paper/2611.34858/', 'en', pages), { path: '/en/arxiv/paper/2611.34858/', exists: true })
  assert.deepEqual(pageIn('/arxiv/papers', 'en', pages), { path: '/en/', exists: false })
})

test('one route per paper and language, with that language only and no abstract', () => {
  const dir = fixture()
  const en = paperRoutes('en', dir)
  const zh = paperRoutes('zh', dir)
  assert.deepEqual(en.map((r) => r.params.id), ['2611.00001', 'nber-w34861', 'doi-10.1145-3773966.3785511'])
  const [one, two] = en.map((r) => r.params)
  assert.equal(one.paper.summary, 'An English summary of paper one.')
  assert.equal(one.description, 'An English summary of paper one.')
  // "Not stated in the abstract" points are left out, not shown as text.
  assert.deepEqual(one.paper.points, [['problem', 'The problem.'], ['method', 'The method.']])
  assert.deepEqual(one.paper.institutions, ['Tongji University'])
  assert.equal(one.paper.relevanceName, 'Core')
  assert.deepEqual(one.paper.domains, ['Asset pricing & factors'])
  assert.equal(one.paper.similar[0].slug, 'doi-10.1145-3773966.3785511')
  // No English summary yet: empty (the page says so) and never the Chinese text.
  assert.equal(two.paper.summary, '')
  assert.match(two.description, /^AI-in-finance paper from 2026-11-29 on Asset pricing & factors, Forecasting, using LLMs & language models\./)
  assert.doesNotMatch(JSON.stringify(en), /[一-鿿]/)
  assert.equal(two.paper.publication, 'Working paper')
  assert.equal(zh[0].params.paper.summary, '第一篇的中文总结。')
  assert.equal(zh[0].params.paper.points.length, 4)
  assert.deepEqual(zh[0].params.paper.institutions, ['同济大学'])
  for (const route of [...en, ...zh]) assert.ok(!('abstract' in route.params.paper))
})

test('paper index and build-time snapshot', () => {
  const dir = fixture()
  const index = [...paperIndex(dir).entries()]
  assert.deepEqual(index[0], ['2611.00001', { id: '2611.00001', date: '2026-11-30', languages: ['zh', 'en'] }])
  // No English summary yet: the English page is not offered to search engines.
  assert.deepEqual(index[1], ['nber-w34861', { id: 'nber:w34861', date: '2026-11-29', languages: ['zh'] }])
  const snap = radarSnapshot(dir)
  assert.equal(snap.total, 3)
  assert.equal(snap.core, 1)
  assert.equal(snap.latest, '2026-11-30')
  assert.equal(snap.generated, '2026-11-30')
  assert.deepEqual(snap.papers.map((p) => p.id), ['2611.00001', 'nber:w34861', 'doi:10.1145/3773966.3785511'])
  assert.equal(snap.taxonomy.finance_domains[0].en, 'Asset pricing & factors')
})

test('without site data there are no paper pages and no snapshot', () => {
  const empty = mkdtempSync(join(tmpdir(), 'paper-pages-none-'))
  assert.deepEqual(paperRoutes('en', empty), [])
  assert.equal(paperIndex(empty).size, 0)
  assert.equal(radarSnapshot(empty), null)
})

test('descriptions are cut at a word boundary', () => {
  assert.equal(clip('short', 10), 'short')
  assert.equal(clip('one two three four five six', 15), 'one two three…')
  assert.ok(clip('很'.repeat(200), 110).length <= 110)
})
