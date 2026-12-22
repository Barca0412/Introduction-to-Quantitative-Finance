// Data for the weekly e-mail (scripts/site/weekly_mail.mjs -> docs/public/weekly-mail/<week>.json),
// read on the server by scripts/site/subscribe/weekly_mail.py. Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAIL, SITE_NEWS_FILE, loadSiteNews, writeMailData } from '../weekly_mail.mjs'

const link = (name, url) => ({ name, name_en: name, url, title: `${name} headline`, lang: 'zh', official: false })
const event = (key, day, week, extra = {}) => ({
  key, day, week, kind: 'institution', importance: 2, relevance: 3, score: 30, zh: `${key} 的中文概括。`, en: `${key} in English.`,
  domains: ['credit-banking', 'none'], sources: 1, links: [link('甲', `https://example.com/${key}`), link('乙', `https://example.org/${key}`)], ...extra,
})

function newsFixture(hidden = '') {
  const dir = mkdtempSync(join(tmpdir(), 'mail-news-'))
  const site = {
    generated_at: '2026-12-14T03:00:00Z', today: '2026-12-14', since: '2026-11-30',
    weeks: [
      { id: '2026-w51', issue: 3, from: '2026-12-14', to: '2026-12-20', current: true, collected: 300, sources: 40, sources_total: 53, relevant: 20, events: 1, picks: ['fresh'] },
      { id: '2026-w50', issue: 2, from: '2026-12-07', to: '2026-12-13', current: false, collected: 2451, sources: 46, sources_total: 53, relevant: 160, events: 24, picks: ['nscale', 'jpm', 'gone'] },
    ],
    events: [
      event('fresh', '2026-12-14', '2026-w51'),
      event('jpm', '2026-12-09', '2026-w50', { zh: '摩根大通建AI实验室训练基础模型。', domains: ['asset-pricing', 'trading'] }),
      event('nscale', '2026-12-10', '2026-w50', { zh: '据报Nscale因融资问题暂缓数据中心项目。', kind: 'capital' }),
      event('gone', '2026-12-10', '2026-w50'),
      event('selloff', '2026-12-11', '2026-w50', { zh: '美股重挫，AI数据中心商Nscale暂停项目加剧融资疑虑。', score: 99 }),
      ...Array.from({ length: 20 }, (_, i) => event(`other-${String(i).padStart(2, '0')}`, '2026-12-08', '2026-w50', { score: 20 + i })),
    ],
  }
  const file = join(dir, 'site.json')
  writeFileSync(file, JSON.stringify(site))
  const hiddenFile = join(dir, 'hidden.yaml')
  writeFileSync(hiddenFile, hidden)
  return { file, hiddenFile }
}

function radarFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'mail-radar-'))
  const write = (file, value) => { mkdirSync(join(dir, file, '..'), { recursive: true }); writeFileSync(join(dir, file), JSON.stringify(value)) }
  const paper = (id, d, r, s, extra = {}) => ({ id, t: `Paper ${id}`, a: ['Ann Lee', 'Bo Wu', 'Cy Ng'], d, r, fo: { s }, tl: `${id} 的一句话总结。`, fd: ['trading', 'none'], tt: ['decision'], dc: 0, ...extra })
  write('recent/papers-0.json', { papers: [
    paper('2612.00001', '2026-12-09', 2, 100, { fd: ['asset-pricing'], tt: ['pricing', 'forecasting'] }),
    paper('2612.00002', '2026-12-09', 3, 40),
    paper('2612.00003', '2026-12-10', 3, 90, { f: ['Department of Finance'] }),
    paper('nber:w36089', '2026-12-08', 3, 60),
    paper('2612.20001', '2026-12-15', 3, 99),
    paper('2612.30001', '2026-12-02', 3, 99),
  ] })
  write('recent/details-0.json', {
    '2612.00002': { ins: [{ n: 'School of Artificial Intelligence' }, { n: '北京大学', ne: 'Peking University' }, { n: '清华大学' }, { n: '复旦大学' }], au: [{ n: 'Ann Lee' }] },
  })
  write('manifest.json', { latest_published_date: '2026-12-15', recent: { papers: [{ file: 'recent/papers-0.json' }], details: [{ file: 'recent/details-0.json' }] }, archive: [] })
  return dir
}

function siteFixture(items = []) {
  const file = join(mkdtempSync(join(tmpdir(), 'mail-site-')), 'site-news.json')
  writeFileSync(file, JSON.stringify(items))
  return file
}

function build(news = newsFixture(), radar = radarFixture(), siteFile = siteFixture()) {
  const out = join(mkdtempSync(join(tmpdir(), 'mail-out-')), 'weekly-mail')
  const written = writeMailData(out, news.file, news.hiddenFile, radar, siteFile)
  const read = (id) => JSON.parse(readFileSync(join(out, `${id}.json`), 'utf8'))
  return { out, written, read }
}

test('one file per news week, with what the mail says about the week', () => {
  const { out, written, read } = build()
  assert.deepEqual(written, ['2026-w51', '2026-w50'])
  assert.deepEqual(readdirSync(out).sort(), ['2026-w50.json', '2026-w51.json'])
  const w50 = read('2026-w50')
  assert.equal(w50.version, MAIL.version)
  assert.deepEqual([w50.id, w50.weekNo, w50.from, w50.to, w50.current], ['2026-w50', 50, '2026-12-07', '2026-12-13', false])
  assert.equal(w50.title, 'AI × 金融周报 第 50 周')
  assert.deepEqual(w50.stats, { sources: 46, collected: 2451, relevant: 160, events: 24, papers: 4, core: 3 })
  assert.deepEqual(w50.links, { issue: '/news/2026-w50/', weekly: '/weekly/2026-w50/', radar: '/arxiv/', issueEn: '/en/news/2026-w50/', radarEn: '/en/arxiv/' })
  assert.equal(read('2026-w51').current, true) // the sender refuses to mail a week that is still running
})

test('top stories in the issue order; more stories by score, repeats of a top story left out', () => {
  const { read } = build(newsFixture('keys:\n  - gone\n'))
  const w50 = read('2026-w50')
  assert.deepEqual(w50.top.map((s) => s.text), ['据报Nscale因融资问题暂缓数据中心项目。', '摩根大通建AI实验室训练基础模型。'])
  assert.deepEqual(w50.top[1].domains, ['asset-pricing', 'trading'])
  assert.deepEqual(w50.top[0].domains, ['credit-banking']) // 'none' is not a field
  // a source without an English name keeps its own name in the English mail
  assert.deepEqual(w50.top[0].links, [{ name: '甲', nameEn: '甲', url: 'https://example.com/nscale' }, { name: '乙', nameEn: '乙', url: 'https://example.org/nscale' }])
  assert.equal(w50.top[0].kind, '融资与资本市场')
  // more than one mail shows, so the sender can move a reader's fields up
  assert.equal(w50.others.length, MAIL.others)
  assert.equal(w50.others[0].text, 'other-19 的中文概括。')
  assert.ok(!w50.others.some((s) => s.text.includes('Nscale')), 'the sell-off "on Nscale" repeats a top story')
  assert.ok(!w50.others.some((s) => s.text.startsWith('gone')), 'a story taken down is gone here too')
})

test("all the week's papers, core first, with the labels the sender matches interests against", () => {
  const { read } = build()
  const papers = read('2026-w50').papers
  assert.deepEqual(papers.map((p) => p.id), ['2612.00003', 'nber:w36089', '2612.00002', '2612.00001'])
  const byId = Object.fromEntries(papers.map((p) => [p.id, p]))
  assert.deepEqual([byId['2612.00001'].fd, byId['2612.00001'].tt, byId['2612.00001'].r, byId['2612.00001'].score], [['asset-pricing'], ['pricing', 'forecasting'], 2, 100])
  assert.deepEqual(byId['2612.00002'].fd, ['trading'])
  assert.equal(byId['2612.00002'].url, '/arxiv/paper/2612.00002/')
  assert.equal(byId['nber:w36089'].url, '/arxiv/paper/nber-w36089/')
  // the school or company, not the department; authors only when no institution is known
  assert.deepEqual([byId['2612.00002'].orgs, byId['2612.00002'].moreOrgs, byId['2612.00002'].authors], [['北京大学', '清华大学'], true, []])
  assert.deepEqual([byId['2612.00003'].orgs, byId['2612.00003'].authors, byId['2612.00003'].moreAuthors], [[], ['Ann Lee', 'Bo Wu'], true])
  assert.equal(byId['2612.00003'].summary, '2612.00003 的一句话总结。')
})

test('without news data nothing is written, and old files do not stay', () => {
  const stale = join(mkdtempSync(join(tmpdir(), 'mail-out-')), 'weekly-mail')
  mkdirSync(stale, { recursive: true })
  writeFileSync(join(stale, '2026-w01.json'), '{}')
  assert.deepEqual(writeMailData(stale, join(tmpdir(), 'no-such-news.json'), join(tmpdir(), 'no-such-hidden.yaml'), radarFixture()), [])
  assert.ok(!existsSync(join(stale, '2026-w01.json')))
})

test('"本站新内容": the entries that went live in the week, at most four, in the file\'s order', () => {
  const item = (date, n) => ({ date, title: `新内容 ${n}`, text: `第 ${n} 条的说明。`, url: `/page-${n}/`, note: 'not mailed',
    ...(n === 1 ? { title_en: `New ${n}`, text_en: `About item ${n}.` } : {}) })
  const siteFile = siteFixture([item('2026-12-06', 0), item('2026-12-07', 1), item('2026-12-13', 2), item('2026-12-09', 3),
    item('2026-12-10', 4), item('2026-12-11', 5), item('2026-12-14', 6)])
  const { read } = build(newsFixture(), radarFixture(), siteFile)
  const w50 = read('2026-w50')
  assert.deepEqual(w50.site.map((x) => x.title), ['新内容 1', '新内容 2', '新内容 3', '新内容 4'])
  assert.deepEqual(w50.site[0], { date: '2026-12-07', title: '新内容 1', text: '第 1 条的说明。', url: '/page-1/', titleEn: 'New 1', textEn: 'About item 1.' })
  assert.deepEqual(read('2026-w51').site.map((x) => x.title), ['新内容 6'])
})

test('"本站新内容": no file means no entries; a broken entry stops the build', () => {
  assert.deepEqual(loadSiteNews(join(tmpdir(), 'no-such-site-news.json')), [])
  assert.throws(() => loadSiteNews(siteFixture([{ date: '2026-12-07', title: 't', text: 'x', url: 'https://elsewhere.test/' }])), /path on the site/)
  assert.throws(() => loadSiteNews(siteFixture([{ date: '12/7', title: 't', text: 'x', url: '/a/' }])), /YYYY-MM-DD/)
  assert.throws(() => loadSiteNews(siteFixture([{ date: '2026-12-07', title: '', text: 'x', url: '/a/' }])), /needs "title"/)
})

test("the editors' list in the repository is well formed", () => {
  const items = loadSiteNews(SITE_NEWS_FILE)
  assert.ok(items.length > 0)
  for (const x of items) assert.ok(x.text.length <= 220, `${x.title}: keep it to a few lines in the mail`)
})
