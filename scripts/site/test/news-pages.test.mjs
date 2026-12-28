// The news pages (scripts/site/news_pages.mjs, docs/<lang>/news/) and their switches
// (theme/components/news/newsText.mjs). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eventId, loadNews, newsWeekRoutes, newsIndex, newsFeedXml, newsItemRoutes, newsPageContents, newsRedirectPaths, readHidden, sourceGroups } from '../news_pages.mjs'
import { NEWS_LIVE, newsIndexed, newsRange, newsWeekTitle, newsWeekDescription, newsDay } from '../../../docs/.vitepress/theme/components/news/newsText.mjs'
import { llmsText } from '../seo.mjs'

const link = (name, url, extra = {}) => ({ name, name_en: extra.en || name, url, title: `${name} headline`, lang: 'en', official: false })
const event = (key, day, week, kind, extra = {}) => ({
  key, day, week, kind, importance: 2, relevance: 3, score: 30, zh: `${key} 的中文概括。`, en: `${key} in English.`,
  domains: [], sources: 1, links: [link('来源', `https://example.com/${key}`)], ...extra,
})

function fixture(hidden = '', extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'news-pages-'))
  const site = {
    generated_at: '2026-12-08T03:00:00Z', today: '2026-12-08', since: '2026-11-30',
    weeks: [
      { id: '2026-w50', issue: 2, from: '2026-12-07', to: '2026-12-13', current: true, collected: 80, sources: 30, sources_total: 38, relevant: 3, events: 1, picks: ['bank'] },
      { id: '2026-w49', issue: 1, from: '2026-11-30', to: '2026-12-06', current: false, collected: 540, sources: 32, sources_total: 38, relevant: 46, events: 3, picks: ['pboc', 'gone'] },
    ],
    events: [
      event('bank', '2026-12-08', '2026-w50', 'institution', { links: [link('亚洲新闻台（CNA）', 'https://cna.example/bank', { en: 'CNA' })] }),
      event('pboc', '2026-12-04', '2026-w49', 'regulation', { importance: 3, sources: 4, links: ['a', 'b', 'c', 'd'].map((x) => link(`源${x}`, `https://example.com/pboc-${x}`)) }),
      event('gone', '2026-12-03', '2026-w49', 'capital'),
      event('zh-only', '2026-12-01', '2026-w49', 'research', { en: '' }),
    ],
  }
  const file = join(dir, 'site.json')
  writeFileSync(file, JSON.stringify({ ...site, ...extra }))
  const hiddenFile = join(dir, 'hidden.yaml')
  writeFileSync(hiddenFile, hidden)
  return { file, hiddenFile }
}

test('news pages are live in Chinese; the English ones stay out of search for now', () => {
  assert.equal(NEWS_LIVE, true)
  assert.equal(newsIndexed('zh'), true)
  assert.equal(newsIndexed('en'), false)
  const llms = llmsText('https://quant.hfthnu.com')
  assert.match(llms, /\[AI × 金融资讯\]\(https:\/\/quant.hfthnu.com\/news\/\)/)
  assert.match(llms, /https:\/\/quant.hfthnu.com\/news\/feed.xml/)
  assert.doesNotMatch(llms, /\/en\/news\//)
})

test('a takedown removes the event, a single link, or the event when no link is left', () => {
  const { file, hiddenFile } = fixture('keys:\n  - gone  # asked by the source, 2026-12-08\nurls:\n  - https://example.com/pboc-b\n  - https://example.com/zh-only\n')
  assert.deepEqual([...readHidden(hiddenFile).keys], ['gone'])
  const news = loadNews(file, hiddenFile)
  assert.deepEqual(news.events.map((e) => e.key), ['bank', 'pboc'])
  assert.deepEqual(news.events[1].links.map((l) => l.url), ['https://example.com/pboc-a', 'https://example.com/pboc-c', 'https://example.com/pboc-d'])
  const w49 = news.weeks.find((w) => w.id === '2026-w49')
  assert.deepEqual([w49.events, w49.picks], [1, ['pboc']])
})

test('weekly issues: top stories first, then by kind; a story without English is left out of the English page', () => {
  const { file, hiddenFile } = fixture()
  const zh = newsWeekRoutes('zh', file, hiddenFile)
  assert.deepEqual(zh.map((r) => r.params.week), ['2026-w50', '2026-w49'])
  const w49 = zh[1].params.news
  assert.equal(w49.title, 'AI × 金融资讯周报 第 49 周（2026 年 11 月 30 日至 12 月 6 日）')
  assert.deepEqual(w49.top.map((e) => e.key), ['pboc', 'gone'])                       // in the order picked
  assert.deepEqual(w49.sections.map((s) => [s.kind, s.events.map((e) => e.key)]), [['research', ['zh-only']]])
  assert.deepEqual([w49.newer, w49.older], ['2026-w50', ''])
  const en = newsWeekRoutes('en', file, hiddenFile)[1].params.news
  assert.equal(en.title, 'AI in Finance News Weekly, Week 49 (Nov 30 – Dec 6, 2026)')
  assert.equal(en.shown, 2)
  assert.equal(newsWeekRoutes('en', file, hiddenFile)[0].params.news.top[0].links[0].name, 'CNA')   // English source names
})

test('the /news/ page: the last 7 days by day, newest first, and every issue', () => {
  const { file, hiddenFile } = fixture()
  const index = newsIndex('zh', file, hiddenFile)
  assert.deepEqual(index.days.map((d) => d.day), ['2026-12-08', '2026-12-04', '2026-12-03'])   // 12-01 is 8 days back
  assert.equal(index.days[0].label, '12 月 8 日 周二')
  assert.deepEqual(index.weeks.map((w) => w.id), ['2026-w50', '2026-w49'])
  assert.deepEqual(newsIndex('zh', join(tmpdir(), 'missing.json'), hiddenFile).days, [])
})

test('RSS: one item per story, newest first, linking to the story page', () => {
  const { file, hiddenFile } = fixture()
  const feed = newsFeedXml('en', 'https://quant.hfthnu.com', { file, hiddenFile })
  assert.match(feed, /<atom:link href="https:\/\/quant.hfthnu.com\/en\/news\/feed.xml"/)
  assert.equal((feed.match(/<item>/g) || []).length, 3)
  assert.match(feed, /<link>https:\/\/quant.hfthnu.com\/en\/news\/item\/2026-12-08-bank\/<\/link>/)
  assert.ok(feed.indexOf('bank in English') < feed.indexOf('pboc in English'))
  // No news data yet: still a valid feed (the pages link to it), just without items.
  const empty = newsFeedXml('zh', 'https://x', { file: join(tmpdir(), 'missing.json'), hiddenFile })
  assert.match(empty, /^<\?xml version="1.0"/)
  assert.match(empty, /<atom:link href="https:\/\/x\/news\/feed.xml"/)
  assert.doesNotMatch(empty, /<item>|<lastBuildDate>/)
  assert.match(empty, /<\/channel>\n<\/rss>/)
})

test('page dates cover every news page in both languages', () => {
  const { file, hiddenFile } = fixture()
  const paths = [...newsPageContents(['zh', 'en'], file, hiddenFile).keys()]
  assert.deepEqual(paths.sort(), ['/en/news/', '/en/news/2026-w49/', '/en/news/2026-w50/',
    '/en/news/item/2026-12-03-gone/', '/en/news/item/2026-12-04-pboc/', '/en/news/item/2026-12-08-bank/',
    '/news/', '/news/2026-w49/', '/news/2026-w50/',
    '/news/item/2026-12-01-zh-only/', '/news/item/2026-12-03-gone/', '/news/item/2026-12-04-pboc/', '/news/item/2026-12-08-bank/'])
})

test('story pages: one per story and language, the first link as the original, the rest by time', () => {
  const pboc = ['a', 'b', 'c', 'd'].map((x, i) => ({ ...link(`源${x}`, `https://example.com/pboc-${x}`), published: `2026-12-04T0${i}:30:00Z` }))
  pboc[0].official = true
  const { file, hiddenFile } = fixture('urls:\n  - https://example.com/pboc-c\n', {
    events: [
      event('pboc', '2026-12-04', '2026-w49', 'regulation', { id: '2026-12-04-pboc', origin: 'official', sources: 4, domains: ['macro-policy'], links: pboc }),
      event('gone', '2026-12-03', '2026-w49', 'capital', { id: '2026-12-02-gone' }),
      event('zh-only', '2026-12-01', '2026-w49', 'research', { en: '' }),
    ],
    redirects: { '2026-12-03-old': '2026-12-04-pboc', '2026-12-01-x': 'missing' },
  })
  const zh = newsItemRoutes('zh', file, hiddenFile, join(tmpdir(), 'no-related.json'))
  assert.deepEqual(zh.map((r) => r.params.id), ['2026-12-04-pboc', '2026-12-02-gone', '2026-12-01-zh-only', '2026-12-03-old'])
  const item = zh[0].params.newsItem
  assert.equal(item.origin.type, 'official')
  assert.equal(item.origin.name, '源a')
  assert.equal(item.origin.time, '2026-12-04 08:30')                      // Beijing time
  assert.deepEqual(item.reports.map((r) => r.name), ['源b', '源d'])        // the taken-down link is left out
  assert.equal(item.other, 'pboc in English.')
  assert.deepEqual([item.newer, item.older?.id], [null, '2026-12-02-gone'])
  assert.match(zh[0].params.description, /^pboc 的中文概括。来源：源a等 4 家，附原文链接。$/)
  assert.deepEqual(zh[3].params.newsRedirect, { to: '2026-12-04-pboc', path: '/news/item/2026-12-04-pboc/' })
  // English: no page for a story without English, and the forwarding page in English
  const en = newsItemRoutes('en', file, hiddenFile, join(tmpdir(), 'no-related.json'))
  assert.deepEqual(en.map((r) => r.params.id), ['2026-12-04-pboc', '2026-12-02-gone', '2026-12-03-old'])
  assert.equal(en[0].params.newsItem.other, '')
  assert.deepEqual([...newsRedirectPaths(['zh', 'en'], file, hiddenFile)], [['/news/item/2026-12-03-old/', '/news/item/2026-12-04-pboc/'], ['/en/news/item/2026-12-03-old/', '/en/news/item/2026-12-04-pboc/']])
  // the first link taken down: the next one is only the earliest report, not the official release
  const { file: f2, hiddenFile: h2 } = fixture('urls:\n  - https://example.com/pboc-a\n', { events: [event('pboc', '2026-12-04', '2026-w49', 'regulation', { origin: 'official', links: pboc })] })
  assert.equal(newsItemRoutes('zh', f2, h2)[0].params.newsItem.origin.type, 'earliest')
})

test('story ids for site data written before ids existed', () => {
  assert.equal(eventId({ key: 'Fed AI!', day: '2026-12-01' }), '2026-12-01-fed-ai')
  assert.equal(eventId({ key: 'x', day: '2026-12-01', id: '2026-11-30-x' }), '2026-11-30-x')
  assert.equal(eventId({ key: '--', day: '2026-12-01' }), '2026-12-01-story')
})

test('issue titles and descriptions', () => {
  const w = { issue: 5, from: '2026-12-28', to: '2027-01-03', collected: 500, sources: 30, events: 1, current: true }
  assert.equal(newsRange('zh', w), '2026 年 12 月 28 日至 2027 年 1 月 3 日')
  assert.equal(newsRange('en', w), 'Dec 28, 2026 – Jan 3, 2027')
  assert.equal(newsWeekTitle('en', w), 'AI in Finance News Weekly, Week 53 (Dec 28, 2026 – Jan 3, 2027)')
  assert.match(newsWeekDescription('en', w), /^Week 53: 1 AI-in-finance story so far from 500 news items in 30 sources/)
  assert.match(newsWeekDescription('zh', w), /^第 53 周：本周到目前为止从 30 个信源收集 500 篇报道，收录与 AI × 金融相关的 1 个事件/)
  assert.equal(newsDay('en', '2026-12-08'), 'Tue, Dec 8')
})

test('related stories: close in meaning and time, same kind or finance area; papers only for non-market stories in a shared area', async () => {
  const { relate } = await import('../news_related.mjs')
  const v = (...xs) => { const n = Math.hypot(...xs); return Float32Array.from(xs, (x) => x / n) }
  const events = [
    { id: 'a', day: '2026-12-10', kind: 'regulation', domains: ['macro-policy'] },
    { id: 'b', day: '2026-12-12', kind: 'research', domains: ['macro-policy'] },  // shares the area
    { id: 'c', day: '2026-12-11', kind: 'capital', domains: ['trading'] },        // neither kind nor area
    { id: 'd', day: '2026-10-01', kind: 'regulation', domains: [] },              // too long ago
    { id: 'e', day: '2026-12-10', kind: 'capital', domains: ['macro-policy'] },
  ]
  const vectors = [v(1, 0.1), v(1, 0.2), v(1, 0.1), v(1, 0), v(1, 0.1)]
  const papers = [{ id: 'p1', domains: ['macro-policy'], vector: v(1, 0.1) }, { id: 'p2', domains: ['trading'], vector: v(1, 0.1) }, { id: 'p3', domains: ['macro-policy'], vector: v(0, 1) }]
  const out = relate(events, vectors, papers)
  assert.deepEqual(out.news.a, ['e', 'b'])
  assert.deepEqual(out.papers.a, ['p1'])      // p2: no shared area; p3: not similar
  assert.deepEqual(out.papers.e, [])          // market stories get no papers
})

test('the source list on the news page leaves out sources on trial', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'news-sources-')), 'sources.yaml')
  writeFileSync(file, [
    'sources:',
    '  - {id: fed, name: 美联储, name_en: Federal Reserve, group: regulator}',
    '  - {id: boj, name: 日本央行, name_en: Bank of Japan, group: regulator, trial: 2026-12-28}',
    '  - {id: scmp, name: 南华早报, group: news_global, trial: 2026-12-28}',
  ].join('\n'))
  assert.deepEqual(sourceGroups('en', file).map(({ group, count, names }) => ({ group, count, names })), [{ group: 'regulator', count: 1, names: ['Federal Reserve'] }])
})
