// Static paper pages (scripts/site/paper_pages.mjs, docs/<lang>/arxiv/paper/[id]/) and
// their addresses (theme/components/radar/paperLinks.mjs). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { codeLinks, paperSlug, paperSitePath, paperSlugOfPath } from '../../../docs/.vitepress/theme/components/radar/paperLinks.mjs'
import { nberPapers, nberRosterOrgs, paperRoutes, paperIndex, radarSnapshot, radarOverview, clip, pageContents, archiveMonth, archiveRoutes, archiveSummaries } from '../paper_pages.mjs'
import { archiveDescription, archiveTitle } from '../../../docs/.vitepress/theme/components/radar/archiveText.mjs'
import { pageIn } from '../../../docs/.vitepress/locales.mjs'

const TAXONOMY = {
  paper_types: [{ id: 'method', zh: '新方法与模型', en: 'New Methods & Models' }],
  task_types: [{ id: 'forecasting', zh: '预测', en: 'Forecasting' }],
  finance_domains: [{ id: 'asset-pricing', zh: '资产定价与因子', en: 'Asset Pricing & Factors' }],
  methods: [{ id: 'llm', zh: '大模型与语言模型', en: 'LLMs & Language Models' }],
  data_markets: [{ id: 'a-share', zh: 'A股', en: 'China A-Shares' }],
  relevance: { 3: '核心', 2: '主要应用' },
  relevance_en: { 3: 'Core', 2: 'Main Application' },
}

/** A small site-data folder in the shape build_site_data.py writes. */
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'paper-pages-'))
  const write = (file, value) => { mkdirSync(join(dir, file, '..'), { recursive: true }); writeFileSync(join(dir, file), typeof value === 'string' ? value : JSON.stringify(value)) }
  const base = { an: 2, fd: ['asset-pricing'], tt: ['forecasting'], m: ['llm'], pt: 'method', dc: 0 }
  write('recent/papers-0.json', { papers: [
    { ...base, id: '2611.00001', t: 'Paper One', a: ['Ann Lee', 'Bo Wu'], d: '2026-11-30', r: 3, ar: 1, u: 'https://arxiv.org/abs/2611.00001', p: 'https://arxiv.org/pdf/2611.00001', tl: '第一篇的中文总结。', te: 'An English summary of paper one.',
      cd: 1, cu: ['https://github.com/ann/one', 'https://huggingface.co/datasets/ann/one-data'] },
    { ...base, id: 'nber:w34861', t: 'Paper Two', a: ['Cy Ng'], an: 1, d: '2026-11-29', r: 2, ar: 0, u: 'https://www.nber.org/papers/w34861', tl: '第二篇的中文总结。', v: { n: 'NBER Working Paper', k: 'working-paper' } },
    { ...base, id: 'doi:10.1145/3773966.3785511', t: 'Paper Three', a: ['Di Xu'], an: 1, d: '2026-11-28', r: 2, ar: 0, u: 'https://doi.org/10.1145/3773966.3785511', tl: '第三篇。' },
    { ...base, id: '2611.00004', t: 'Paper Four', a: ['Ed Yu'], an: 1, d: '2026-11-27', r: 2, ar: 1, u: 'https://arxiv.org/abs/2611.00004', tl: '第四篇。' },
  ] })
  // The full history (data/papers.json): abstracts, including one for a non-arXiv paper.
  write('history.json', { papers: [
    { id: '2611.00004', abstract: '  We study   factor\n models. ' },
    { id: 'nber:w34861', abstract: 'An NBER abstract.' },
    { id: '2611.00001', abstract: 'Paper one abstract.' },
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

test('overview includes just the latest core week, bilingual points and recent neighbours', () => {
  const dir = fixture()
  const dims = { finance_domains: { total: { 'asset-pricing': 3 } }, task_types: { total: { forecasting: 3 } } }
  const grid = { rows: ['asset-pricing'], cols: ['forecasting'], cells: [[3]] }
  writeFileSync(join(dir, 'stats.json'), JSON.stringify({ facets: { dims, grid } }))
  const overview = radarOverview(dir)
  assert.deepEqual(overview.stats.facets, { dims, grid })
  assert.equal(overview.stats.summary.total_papers, 3)
  assert.equal(overview.generated, '2026-11-30T14:12:45+00:00')
  assert.deepEqual(overview.papers.map(p => p.id), ['2611.00001'])
  assert.equal(overview.featured.id, '2611.00001')
  assert.equal(overview.points.points.problem, '问题。')
  assert.equal(overview.points.points_en.problem, 'The problem.')
  assert.equal(overview.similar[0].id, 'doi:10.1145/3773966.3785511')
  assert.doesNotMatch(JSON.stringify(overview), /"vectors"|"abstract"|"authors"/)
  assert.equal(radarOverview(mkdtempSync(join(tmpdir(), 'empty-overview-'))), null)
})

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

test('one route per paper and language; an arXiv abstract only where the English summary is missing', () => {
  const dir = fixture()
  const en = paperRoutes('en', dir, join(dir, 'history.json'))
  const zh = paperRoutes('zh', dir, join(dir, 'history.json'))
  assert.deepEqual(en.map((r) => r.params.id), ['2611.00001', 'nber-w34861', 'doi-10.1145-3773966.3785511', '2611.00004'])
  const [one, two] = en.map((r) => r.params)
  assert.equal(one.paper.summary, 'An English summary of paper one.')
  assert.equal(one.description, 'An English summary of paper one.')
  // "Not stated in the abstract" points are left out, not shown as text.
  assert.deepEqual(one.paper.points, [['problem', 'The problem.'], ['method', 'The method.']])
  assert.deepEqual(one.paper.institutions, ['Tongji University'])
  assert.equal(one.paper.relevanceName, 'Core')
  assert.deepEqual(one.paper.domains, ['Asset Pricing & Factors'])
  assert.equal(one.paper.similar[0].slug, 'doi-10.1145-3773966.3785511')
  // No English summary yet: empty (the page says so) and never the Chinese text.
  assert.equal(two.paper.summary, '')
  assert.match(two.description, /^AI-in-finance paper from 2026-11-29 on Asset Pricing & Factors, Forecasting, using LLMs & Language Models\./)
  assert.doesNotMatch(JSON.stringify(en), /[一-鿿]/)
  assert.equal(two.paper.publication, 'Working Paper')
  assert.equal(zh[0].params.paper.summary, '第一篇的中文总结。')
  assert.equal(zh[0].params.paper.points.length, 4)
  assert.deepEqual(zh[0].params.paper.institutions, ['同济大学'])
  // The arXiv abstract only where an English page has no English summary, and only for arXiv papers.
  assert.equal(one.paper.abstract, '')
  assert.equal(two.paper.abstract, '')
  const four = en[3].params
  assert.equal(four.paper.abstract, 'We study factor models.')
  assert.equal(four.description, 'We study factor models.')
  for (const route of zh) assert.equal(route.params.paper.abstract, '')
  // Without the full history there is simply no abstract.
  assert.equal(paperRoutes('en', dir, join(dir, 'missing.json'))[3].params.paper.abstract, '')
})

test('code links: from the site field cu to the page, in both languages', () => {
  const dir = fixture()
  for (const code of ['zh', 'en']) {
    const [one, two] = paperRoutes(code, dir, join(dir, 'history.json')).map((r) => r.params.paper)
    assert.deepEqual(one.code, [
      { url: 'https://github.com/ann/one', label: 'github.com/ann/one', source: true },
      { url: 'https://huggingface.co/datasets/ann/one-data', label: 'huggingface.co/datasets/ann/one-data', source: false },
    ])
    assert.equal(one.hasCode, true)
    assert.deepEqual(two.code, [])
  }
  // Only https links to the code hosts get through; anything else in the data is dropped.
  assert.deepEqual(codeLinks(['javascript:alert(1)', 'http://github.com/a/b', 'https://example.com/a/b', 'https://gitlab.com/g/s/p', 42]),
    [{ url: 'https://gitlab.com/g/s/p', label: 'gitlab.com/g/s/p', source: true }])
  assert.deepEqual(codeLinks(undefined), [])
})

test('paper index and build-time snapshot', () => {
  const dir = fixture()
  const index = [...paperIndex(dir).entries()]
  assert.deepEqual(index[0], ['2611.00001', { id: '2611.00001', date: '2026-11-30', languages: ['zh', 'en'] }])
  // No English summary yet: the English page is not offered to search engines.
  assert.deepEqual(index[1], ['nber-w34861', { id: 'nber:w34861', date: '2026-11-29', languages: ['zh'] }])
  const snap = radarSnapshot(dir)
  assert.equal(snap.total, 3) // the manifest's count
  assert.equal(snap.core, 1)
  assert.equal(snap.latest, '2026-11-30')
  assert.equal(snap.generated, '2026-11-30')
  assert.equal(snap.version, '2026-11-30T14:12:45+00:00')
  assert.deepEqual(snap.home.map(p => p.id), ['2611.00001'])
  assert.deepEqual(snap.papers.map((p) => p.id), ['2611.00001', 'nber:w34861', 'doi:10.1145/3773966.3785511', '2611.00004'])
  assert.equal(snap.taxonomy.finance_domains[0].en, 'Asset Pricing & Factors')
})

test('home keeps four core papers in feed order even below the first page', () => {
  const dir = fixture()
  const rows = Array.from({ length: 36 }, (_, i) => ({
    id: '2611.' + String(10000 + i), d: i < 31 ? '2026-11-30' : '2026-11-29', r: i < 31 ? 2 : 3,
  }))
  writeFileSync(join(dir, 'recent/papers-0.json'), JSON.stringify({ papers: rows }))
  const snap = radarSnapshot(dir)
  assert.equal(snap.papers.some(p => p.r === 3), false)
  assert.deepEqual(snap.home.map(p => p.id), rows.slice(31, 35).map(p => p.id))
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

test('what each generated page shows, for its last-changed date', () => {
  const dir = fixture()
  const contents = pageContents(['zh', 'en'], dir, join(dir, 'history.json'))
  assert.ok(contents.has('/arxiv/paper/2611.00001/'))
  assert.ok(contents.has('/en/arxiv/paper/nber-w34861/'))
  assert.ok(contents.has('/en/arxiv/weekly/2026-w49/'))
  assert.ok(contents.has('/en/arxiv/weekly/'))
  const one = contents.get('/en/arxiv/paper/2611.00001/')
  assert.equal(one.paper.summary, 'An English summary of paper one.')
  // Similar papers shift as new papers arrive; that is not a change to this page.
  assert.ok(!('similar' in one.paper))
  // The weekly digest carries its issue number (the week of 2026-11-30 is No. 5).
  assert.equal(contents.get('/en/arxiv/weekly/2026-w49/').issue, 5)
})

test('NBER list uses public recent and archived records, with no abstract fallback', () => {
  const dir = fixture()
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json')))
  manifest.archive.push({ papers: [{ file: 'old.json' }] })
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(dir, 'old.json'), JSON.stringify({ papers: [
    { id: 'nber:w30000', d: '2023-01-01', t: 'Older paper', te: 'English summary' },
    { id: 'doi:10.0000/other', t: 'Other', v: { k: 'working-paper' } },
    { id: 'nber:invalid', t: 'Bad number' },
  ] }))
  const list = nberPapers(dir)
  assert.deepEqual(list.map(p => p.number), ['w34861', 'w30000'])
  assert.deepEqual(list[0].authors, ['Cy Ng'])
  assert.equal(list[0].zh, '第二篇的中文总结。')
  assert.equal(list[0].en, '')
  assert.equal(list[1].en, 'English summary')
  assert.deepEqual(nberPapers(join(dir, 'missing')), [])
})

test('NBER papers without affiliations take their authors\' institutions from the scholar directory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scholars-'))
  const file = join(dir, 'scholars.json')
  writeFileSync(file, JSON.stringify({ people: [
    { name: 'Markus K. Brunnermeier', org: 'Princeton University' },
    { name: 'José Pérez', org: 'Uni A' },
    { name: 'Ann Lee', org: 'Uni B' }, { name: 'Ann B. Lee', org: 'Uni C' }, // 同名两人：拿不准，不用
  ] }))
  const record = { id: 'nber:w1', a: [] }
  // 中间名、重音不同也能对上；同名的两个人谁也不用；按作者顺序去重
  assert.deepEqual(nberRosterOrgs(record, { au: [{ n: 'Markus Brunnermeier' }, { n: 'Jose Perez' }, { n: 'Ann Lee' }, { n: 'M. K. Brunnermeier' }] }, file), ['Princeton University', 'Uni A'])
  // 已有单位、不是 NBER 的，都不补
  assert.deepEqual(nberRosterOrgs(record, { au: [{ n: 'Markus Brunnermeier' }], ins: [{ n: 'X' }] }, file), [])
  assert.deepEqual(nberRosterOrgs({ id: 'arxiv:1', a: ['Markus Brunnermeier'] }, null, file), [])
})

test('papers by month: every paper page is linked once, older papers share one page', () => {
  const dir = fixture()
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json')))
  manifest.archive.push({ papers: [{ file: 'old.json' }] })
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(dir, 'old.json'), JSON.stringify({ papers: [
    { id: 'doi:10.0000/year', d: '2026-01-01', t: 'Known by its year', ar: 0 },
    { id: '2601.00001', d: '2026-01-01', t: 'New Year paper', ar: 1 },
    { id: '2412.00001', d: '2024-12-05', t: 'Old paper', ar: 1 },
    { id: 'doi:10.0000/none', t: 'No date', ar: 0 },
  ] }))
  assert.deepEqual(archiveSummaries(dir), [
    { id: '2026-11', count: 4, core: 1, current: true },
    { id: '2026-01', count: 2, core: 0, current: false },
    { id: 'earlier', count: 2, core: 0, current: false },
  ])
  for (const code of ['zh', 'en']) {
    const listed = archiveRoutes(code, dir).flatMap(({ params }) => params.archive.papers.map((p) => p.slug))
    assert.deepEqual([...listed].sort(), [...paperIndex(dir).keys()].sort())
  }
  const [nov, jan, old] = archiveRoutes('en', dir).map(({ params }) => params.archive)
  assert.deepEqual([nov.newer, nov.older, jan.newer, old.newer, old.older], ['', '2026-01', '2026-11', '2026-01', ''])
  assert.equal(nov.papers[0].summary, 'An English summary of paper one.')
  // A conference paper known only by its year shows the year; an arXiv paper of 1 January its day.
  assert.deepEqual(Object.fromEntries(jan.papers.map((p) => [p.title, p.date])), { 'Known by its year': '2026', 'New Year paper': '2026-01-01' })
  const contents = pageContents(['zh', 'en'], dir, join(dir, 'history.json'))
  for (const path of ['/arxiv/archive/', '/en/arxiv/archive/', '/arxiv/archive/2026-11/', '/en/arxiv/archive/earlier/']) assert.ok(contents.has(path), path)
  // A new month changes the pager of the month before, not its content.
  assert.ok(!('newer' in contents.get('/arxiv/archive/2026-01/')))
})

test('papers by month: titles and descriptions fit a search result', () => {
  assert.equal(archiveMonth('2025-12-31'), 'earlier')
  assert.equal(archiveMonth('2026-01-01'), '2026-01')
  assert.equal(archiveTitle('en', { id: '2026-11' }), 'AI in Finance Papers, November 2026')
  assert.equal(archiveTitle('zh', { id: '2026-11' }), '2026 年 11 月的 AI × 金融论文')
  for (const month of [{ id: '2027-09', count: 1234, current: true }, { id: 'earlier', count: 22 }]) {
    assert.ok(`${archiveTitle('en', month)} | FinPaperRadar`.length <= 60)
    assert.ok(archiveDescription('en', month).length <= 155, archiveDescription('en', month))
  }
  assert.deepEqual(pageIn('/arxiv/archive/2026-11/', 'en', { en: ['/'] }), { path: '/en/arxiv/archive/2026-11/', exists: true })
})
