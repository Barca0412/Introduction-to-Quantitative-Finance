// Being found: IndexNow (scripts/site/indexnow.mjs), the radar's facts text (radarFacts.mjs),
// weekly digests and RSS (scripts/site/paper_pages.mjs). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { sitemapEntries, changedUrls, payload, INDEXNOW_KEY, SITE } from '../indexnow.mjs'
import { fivePoints, homeMeta, aboutMeta, faqEn, dayEn } from '../../../docs/.vitepress/theme/components/radar/radarFacts.mjs'
import { weekId, mondayOf, weekIssue } from '../paper_pages.mjs'
import { weekRange, weekTitle, weekDescription } from '../../../docs/.vitepress/theme/components/radar/weekText.mjs'

const sitemap = (rows) => `<urlset>${rows.map(([loc, mod]) => `<url><loc>${loc}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ''}</url>`).join('')}</urlset>`

test('IndexNow sends new and changed URLs of this site only, and its key file is public', () => {
  const prev = sitemapEntries(sitemap([[`${SITE}/a`, '2026-11-01'], [`${SITE}/b`, '2026-11-01']]))
  const next = sitemapEntries(sitemap([[`${SITE}/a`, '2026-11-01'], [`${SITE}/b`, '2026-11-30'], [`${SITE}/c`, ''], ['https://example.com/x', '']]))
  assert.deepEqual(changedUrls(next, prev), [`${SITE}/b`, `${SITE}/c`])
  assert.deepEqual(changedUrls(next, prev, { all: true }), [`${SITE}/a`, `${SITE}/b`, `${SITE}/c`])
  assert.deepEqual(changedUrls(next, null), [`${SITE}/a`, `${SITE}/b`, `${SITE}/c`])
  assert.deepEqual(payload([`${SITE}/b`]), { host: 'quant.hfthnu.com', key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList: [`${SITE}/b`] })
  const keyFile = new URL(`../../../docs/public/${INDEXNOW_KEY}.txt`, import.meta.url)
  assert.ok(existsSync(keyFile))
  assert.equal(readFileSync(keyFile, 'utf8'), INDEXNOW_KEY)
  assert.match(INDEXNOW_KEY, /^[a-f0-9]{32}$/)
})

test('the five points use the numbers given and say how many English summaries exist', () => {
  const f = { total: 485, core: 335, english: 300, latest: '2026-11-30', origin: 'https://x', hf: 'o/n' }
  const text = fivePoints(f)
  assert.match(text, /AI-in-finance research only/)
  assert.match(text, /updated daily .* 30 Nov 2026/)
  assert.match(text, /in English for 300 of 485 papers so far/)
  assert.match(text, /485 papers \(335 core\) is searchable/)
  assert.match(text, /an RSS feed, JSON files and a Hugging Face dataset\./)
  assert.match(fivePoints({ ...f, english: 485, hf: '' }), /, in English\. .*an RSS feed and JSON files\./)
  for (const meta of [homeMeta(f), aboutMeta(f), homeMeta({ ...f, total: 12345, english: 12345 }), aboutMeta({ ...f, total: 12345, english: 9999 })]) assert.ok(meta.length <= 155, `${meta.length}: ${meta}`)
  assert.match(homeMeta(f), /485 AI-in-finance papers \(300 with English summaries\)/)
  assert.match(aboutMeta(f), /485 papers, 300 with English summaries/)
  assert.match(homeMeta({ ...f, english: 485 }), /\(all with English summaries\)/)
  const faq = faqEn(f)
  assert.equal(faq[0].q, 'Is there a daily digest of AI in finance papers from arXiv?')
  assert.ok(faq.every((item) => item.q.endsWith('?') && item.a.length > 40))
  assert.match(faq.find((i) => /RSS/.test(i.q)).links.map(([, u]) => u).join(' '), /https:\/\/x\/en\/arxiv\/feed\.xml/)
  assert.equal(dayEn('2026-01-05'), '5 Jan 2026')
})

test('weekly digests: ISO weeks, ranges and titles', () => {
  assert.equal(mondayOf('2026-12-06'), '2026-11-30')
  assert.equal(weekId('2026-11-30'), '2026-w49')
  assert.equal(weekId('2026-12-28'), '2026-w53')
  assert.equal(weekId('2027-01-04'), '2027-w01')
  assert.equal(weekRange({ from: '2026-11-30', to: '2026-12-06' }), 'Nov 30 – Dec 6, 2026')
  assert.equal(weekRange({ from: '2026-11-23', to: '2026-11-29' }), 'Nov 23 – 29, 2026')
  assert.equal(weekRange({ from: '2026-12-28', to: '2027-01-03' }), 'Dec 28, 2026 – Jan 3, 2027')
  // Issue numbers: the week of 2 Nov 2026 (daily collection began) is No. 1.
  assert.equal(weekIssue('2026-11-02'), 1)
  assert.equal(weekIssue('2026-11-30'), 5)
  assert.equal(weekIssue('2027-01-04'), 10)
  const w = { issue: 5, from: '2026-11-30', to: '2026-12-06', papers: 61, core: new Array(28) }
  assert.equal(weekTitle(w), 'AI in Finance Paper Digest No. 5 (Nov 30 – Dec 6, 2026)')
  assert.equal(weekDescription(w), 'FinPaperRadar weekly digest No. 5: 28 core papers out of 61 new AI-in-finance papers from Nov 30 – Dec 6, 2026, each with a one-line summary.')
  assert.match(weekDescription({ ...w, current: true }), /28 core papers so far out of 61/)
  assert.match(weekDescription({ ...w, core: undefined, coreCount: 0, papers: 1 }), /: 1 new AI-in-finance paper from .*; no core papers yet\.$/)
  // Search titles and descriptions stay short, even for a week across two years.
  const long = { issue: 123, from: '2027-12-27', to: '2028-01-02', papers: 1234, coreCount: 567, current: true }
  assert.ok(weekTitle(long).length <= 64, weekTitle(long))
  assert.ok(weekDescription(long).length <= 160, weekDescription(long))
  assert.ok(weekTitle(w).length <= 60 && weekDescription(w).length <= 155)
})
