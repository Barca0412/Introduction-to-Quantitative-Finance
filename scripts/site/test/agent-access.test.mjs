import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadNews } from '../news_pages.mjs'
import { newsDataset, reportDataset, sortRecords, writeSnapshot } from '../public_data.mjs'
import { reach } from '../agent_data.mjs'
import { translate } from '../../../docs/.vitepress/theme/i18n/core.mjs'
import { HOSTED, browserSearch, clients, connectors, cursorLink, instructions, otherPages } from '../../../docs/.vitepress/theme/components/agent/access.mjs'
import { datasets, pageDatasets } from '../../../docs/.vitepress/theme/components/agent/research.mjs'

const stamp = '2026-12-14T00:00:00Z'
const row = { t: 'ETF 研究', p: '资料/卖方金工研报/测试/ETF #1.pdf', g: 0, c: ['资料/研报复现代码/ETF/'] }
const reports = reportDataset({ groups: [{ name: '研究' }], items: [
  row, { ...row, p: '其他.pdf', u: 'https://example.org/a', d: '2026-12-10', c: [] },
] }, stamp)

test('broker links use the public reader and code page, preserving null dates and unhosted links', () => {
  const [dated, unknown] = sortRecords('reports', [...reports.records])
  assert.equal(dated.url, 'https://example.org/a')
  assert.equal(unknown.date, null)
  assert.equal(unknown.broker, null)
  assert.match(unknown.url, /\/library\/read\?f=.*ETF%20%231.pdf$/)
  assert.match(unknown.code_urls[0], /\/library\/code\?d=.*\/ETF$/)
  assert.ok(!('p' in unknown))
})

test('news export respects article and event removals and keeps repeated keys in different weeks', () => {
  const root = mkdtempSync(join(tmpdir(), 'agent-news-'))
  const file = join(root, 'site.json'), hidden = join(root, 'hidden.yaml')
  const item = { key: 'same', day: '2026-12-01', week: '2026-w49', zh: '消息', kind: 'research',
    links: [{ url: 'https://example.org/drop', title: 'hidden' }, { url: 'https://example.org/keep', name: 'A' }] }
  writeFileSync(file, JSON.stringify({ generated_at: stamp, events: [
    item, { ...item, key: 'removed' }, { ...item, week: '2026-w50', day: '2026-12-09' },
  ] }))
  writeFileSync(hidden, 'keys: [removed]\nurls: [https://example.org/drop]\n')
  const data = newsDataset(loadNews(file, hidden))
  assert.equal(data.records.length, 2)
  assert.notEqual(data.records[0].id, data.records[1].id)
  assert.equal(data.records[0].url, 'https://example.org/keep')
  assert.doesNotMatch(JSON.stringify(data), /removed|hidden|drop/)
})

test('all clients have localized, copyable lookup and setup instructions', () => {
  for (const code of ['zh', 'en']) {
    const t = (key, vars) => translate(code, key, vars)
    for (const client of clients) {
      const opts = { client, catalog: 'https://example.org/data/v1/catalog.json', q: 'ETF "A"' }
      const question = instructions(t, opts)
      assert.ok(question.includes(JSON.stringify({ q: opts.q, limit: 3 })))
      assert.ok(question.includes(opts.catalog))
      assert.match(question, /search_research/)
      const setup = instructions(t, { ...opts, setup: true })
      assert.ok(setup.includes(client))
      assert.match(setup, /list_datasets/)
      assert.ok(setup.includes({ Codex: 'codex mcp add', 'Claude Code': 'claude mcp add', WorkBuddy: '.workbuddy/mcp.json' }[client]))
    }
  }
})

test('browser search loads verified arrays, caches them and never sends the query', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-preview-'))
  writeSnapshot(dir, { reports })
  const paths = []
  const read = async path => {
    paths.push(path)
    return new Response(readFileSync(join(dir, path)))
  }
  const search = browserSearch('', read)
  assert.equal((await search('ETF')).reports.total, 2)
  assert.equal((await search('sensitive')).reports.total, 0)
  assert.equal(paths.length, 2)
  assert.doesNotMatch(paths.join(' '), /ETF|sensitive/)
  const broken = browserSearch('', path => path === 'catalog.json' ? read(path) : new Response('[]'))
  assert.deepEqual(await broken('ETF'), {})
})

test('every AI tool on the page has its steps in both languages and carries the MCP address', () => {
  const mcp = 'https://quant.hfthnu.com/mcp'
  assert.equal(HOSTED.mcp, mcp)
  assert.equal(new Set(connectors.map(c => c.id)).size, connectors.length)
  for (const code of ['zh', 'en']) {
    const t = (key, vars) => translate(code, key, vars)
    assert.ok(t('agent.supported', { count: connectors.length }).includes(String(connectors.length)))
    assert.ok(t('agent.chatMessage', { mcp }).includes(mcp))
    assert.equal(t('agent.examples').split('|').length, 4)
    for (const c of connectors) {
      const steps = t('agent.steps.' + c.id)
      assert.notEqual(steps, 'agent.steps.' + c.id, c.id)
      assert.ok(steps.split('|').every(step => step.trim().length > 8), c.id)
      assert.notEqual(t('agent.how.' + c.how), 'agent.how.' + c.how)
      if (c.open) assert.notEqual(t('agent.open.' + c.id), 'agent.open.' + c.id, c.id)
      if (c.how === 'either') assert.equal(t('agent.client.' + c.id).split('|').length, 3, c.id)
    }
    assert.ok(t('agent.clientMessage', { mcp }).includes(mcp))
    for (const key of ['papers', 'journals', 'reports', 'meetings', 'news', 'people']) assert.notEqual(t('agent.stat.' + key), 'agent.stat.' + key)
    // The page's list of what else the MCP server searches: every collection beyond the trial's four.
    assert.deepEqual(Object.keys(otherPages), datasets.filter(name => !pageDatasets.includes(name)))
    for (const name of datasets.filter(name => !pageDatasets.includes(name))) {
      assert.notEqual(t('agent.ds.' + name), 'agent.ds.' + name, name)
      assert.notEqual(t('agent.ds.' + name + 'Info'), 'agent.ds.' + name + 'Info', name)
    }
  }
  for (const c of connectors) {
    const logo = new URL(`../../../docs/public/agent-logos/${c.id}.svg`, import.meta.url)
    assert.ok(existsSync(logo), c.id)
    assert.doesNotMatch(readFileSync(logo, 'utf8'), /<script|\son\w+=|href="http/i, c.id)
    assert.ok(c.brand.length >= 1 && c.brand.every(Boolean) && c.wash > 0 && c.wash <= 100, c.id)
    if (c.copy !== 'chat') assert.ok(c.copy.endsWith(mcp), c.id)
    if (c.open) assert.match(c.open, /^https:\/\//)
  }
  const link = new URL(cursorLink(mcp))
  assert.equal(link.origin + link.pathname, 'https://cursor.com/en/install-mcp')
  assert.equal(link.searchParams.get('name'), 'finpaperradar')
  assert.deepEqual(JSON.parse(Buffer.from(link.searchParams.get('config'), 'base64').toString()), { url: mcp })
})

test('the numbers the agent page leads with are counted from the served records', () => {
  const data = {
    papers: { records: [
      { title: 'LLM alpha', summary: { zh: '大模型因子', en: 'LLM factors' }, authors: ['Ann Lee', 'Bo Wu'], affiliations: ['The University of X (UK)', 'university of x', '\\affiliationmark1 Y Lab'], url: 'https://a' },
    ] },
    meetings: { records: [
      { conference: 'cicf', authors_display: 'ann lee, Cai Di 等', title: 'Risk', url: 'https://b' },
      { conference: 'efa', authors_display: 'Dee', title: 'Pricing', url: 'https://c' },
      { conference: 'cicf', authors_display: '', title: 'Credit', url: 'https://d' },
    ] },
    reports: { records: [{ broker: '甲证券', title: '因子' }, { broker: '甲证券', title: '择时' }, { broker: '乙证券', title: 'ETF' }] },
  }
  const s = reach(data, {
    scanned: 39326, weeks: [{ collected: 100, sources_total: 50 }, { collected: 20, sources_total: 53 }],
    accepted: { count: 3, venues: [{ name: 'ACM ICAIF', n: 2 }, { name: 'KDD', n: 1 }] },
  })
  // Chinese characters count one each, Latin words one each; links and ids are not text.
  // Paper 2 + 5 + 2 + 4 + 5 + 3 + 3, meetings 7 + 3 + 2, reports 5 + 5 + 4.
  assert.equal(s.words, 24 + 12 + 14)
  assert.equal(s.researchers, 4)
  assert.equal(s.institutions, 2)
  assert.equal(s.brokers, 2)
  assert.deepEqual(s.financeVenues, ['EFA', 'CICF'])
  assert.deepEqual(s.aiVenues, ['ICAIF', 'KDD'])
  assert.equal(s.collected, 120)
  assert.equal(s.sources, 53)
  assert.equal(s.meetings, 3)
  assert.equal(s.aiPapers, 3)
})
