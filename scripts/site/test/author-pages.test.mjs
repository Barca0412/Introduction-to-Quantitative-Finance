// The pages of the Chinese journals' authors (scripts/site/author_pages.mjs, components/library/journalAuthor.mjs)
// and the links to them from the papers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authorIndex, authorPageContents, authorRoutes, loadAuthors } from '../author_pages.mjs'
import { journalRoutes, loadJournals } from '../journal_pages.mjs'
import { attachAuthorPages, authorIdOfPath, authorSitePath, authorView } from '../../../docs/.vitepress/theme/components/library/journalAuthor.mjs'
import { journalPapers } from '../../../docs/.vitepress/theme/library.data.js'
import { MESSAGES } from '../../../docs/.vitepress/theme/i18n/messages/index.mjs'

const SOURCES = [{ id: 'jryj', name: '金融研究', name_en: 'Journal of Financial Research', group: 'domestic', count: 4 }, { id: 'jbf', name: 'Journal of Banking & Finance', name_en: 'Journal of Banking & Finance', group: 'overseas', count: 1 }]
const TAGS = { version: 't2', tagged: 3, f: [{ id: 'asset-pricing', zh: '资产定价', en: 'Asset Pricing', n: 3, g: 'finance' }, { id: 'credit-banking', zh: '银行与信贷', en: 'Banking & Credit', n: 1, g: 'finance' }], m: [{ id: 'did', zh: '双重差分', en: 'Difference-in-Differences', n: 2 }], dt: [], r: [] }
const ITEMS = [
  { p: 'jryj-000004', d: '2026-08-25', s: 'jryj', t: '第四篇', te: 'The Fourth', u: 'https://x/4', a: '张三, 李四', z: '概括。', e: '', f: ['asset-pricing'], m: ['did'] },
  { p: 'jbf-rates-aaaaaa', d: '2026-03-04', s: 'jbf', t: 'Rates and Returns', tz: '利率与收益', u: 'https://doi.org/10.1/x', a: 'San Zhang, Bo Wu', z: '概括。', e: 'Summary.', f: ['asset-pricing'] },
  { p: 'jryj-000003', d: '2025-12-25', s: 'jryj', t: '第三篇', u: 'https://x/3', a: '王五, 张三, 李四, 赵六 等', al: ['王五', '张三', '李四', '赵六', '钱七'], z: '概括。', e: '', f: ['asset-pricing', 'credit-banking'], m: ['did'] },
  { p: 'jryj-000002', d: '2024-09-25', s: 'jryj', t: '第二篇', u: 'https://x/2', a: '张三', z: '概括。', e: '' },
  { p: 'jryj-000001', d: '2023-10-25', s: 'jryj', t: '第一篇', u: 'https://x/1', a: '李四, 孙八', z: '概括。', e: '' },
]
const PEOPLE = [
  { id: 'zhang-san-111111', name: '张三', en: 'San Zhang',
    orgs: [{ n: '厦门大学', o: '厦门大学经济学院', e: 'Xiamen University', a: '2025-12-25', b: '2026-08-25' }, { n: '中央财经大学', o: '中央财经大学金融学院', a: '2024-09-25', b: '2024-09-25' }],
    papers: [['jryj-000004', 0], ['jryj-000003', 1], ['jryj-000002', 0]], abroad: [['jbf-rates-aaaaaa', 0]], co: [['李四', 2, 'li-si-222222'], ['王五', 1, '']] },
  { id: 'li-si-222222', name: '李四', en: 'Si Li', orgs: [], papers: [['jryj-000004', 1], ['jryj-000003', 2], ['jryj-000001', 0]], co: [['张三', 2, 'zhang-san-111111']] },
  // A paper that has left the site (an overseas paper older than a year) is not listed; with none left there is no page.
  { id: 'gone-333333', name: '周九', en: 'Jiu Zhou', orgs: [], papers: [['jryj-gone', 0]], co: [] },
]
function fixture({ authors = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'author-pages-'))
  const file = join(dir, 'site.json')
  writeFileSync(file, JSON.stringify({ generated: '2026-12-23', sources: SOURCES, items: ITEMS, tags: TAGS }))
  if (authors) writeFileSync(join(dir, 'authors.json'), JSON.stringify({ generated: '2026-12-23', least: 3, people: PEOPLE }))
  const library = join(dir, 'papers.json')
  writeFileSync(library, JSON.stringify({ papers: [] }))
  return { dir, file, library }
}

test('an author page has an address in each language that reads back to its id', () => {
  assert.equal(authorSitePath('zhang-san-111111'), '/library/author/zhang-san-111111/')
  assert.equal(authorSitePath('zhang-san-111111', 'en'), '/en/library/author/zhang-san-111111/')
  assert.equal(authorIdOfPath('/library/author/zhang-san-111111/'), 'zhang-san-111111')
  assert.equal(authorIdOfPath('library/author/zhang-san-111111/index.md'), 'zhang-san-111111')
  assert.equal(authorIdOfPath('/library/author/[id]/'), '', 'the template is not a page')
  assert.equal(authorIdOfPath('/library/paper/jryj-000001/'), '')
})

test('one page per author who has a page and a paper on the site, in both languages', () => {
  const { file } = fixture()
  const zh = authorRoutes('zh', file)
  assert.deepEqual(zh.map((r) => r.params.id), ['zhang-san-111111', 'li-si-222222'], 'as many pages as authors.json has people with papers here')
  assert.deepEqual(authorRoutes('en', file).map((r) => r.params.id), zh.map((r) => r.params.id))
  assert.deepEqual([...authorIndex(file).keys()], ['zhang-san-111111', 'li-si-222222'])
  assert.deepEqual(authorIndex(file).get('li-si-222222').languages, ['zh', 'en'])
  const pages = authorPageContents(['zh', 'en'], file)
  assert.deepEqual([...pages.keys()].sort(), ['/en/library/author/li-si-222222/', '/en/library/author/zhang-san-111111/', '/library/author/li-si-222222/', '/library/author/zhang-san-111111/'])
})

test('a page shows the papers newest first with their journals, the co-authors and the institutions with years', () => {
  const { file } = fixture()
  const [{ params }] = authorRoutes('zh', file)
  const author = params.journalAuthor
  assert.equal(author.name, '张三')
  assert.equal(author.other, 'San Zhang')
  assert.deepEqual(author.papers.map((p) => p.slug), ['jryj-000004', 'jryj-000003', 'jryj-000002'])
  assert.deepEqual(author.papers[1].with, ['王五', '李四', '赵六', '钱七'], 'all the other authors, not the four of the list')
  assert.equal(author.papers[0].journal, '金融研究')
  assert.deepEqual(author.abroad.map((p) => [p.slug, p.title, p.original]), [['jbf-rates-aaaaaa', '利率与收益', 'Rates and Returns']])
  assert.deepEqual(author.orgs, [{ name: '厦门大学经济学院', university: '厦门大学', universityEn: 'Xiamen University', from: '2025', to: '2026' }, { name: '中央财经大学金融学院', university: '中央财经大学', universityEn: '', from: '2024', to: '2024' }])
  assert.deepEqual(author.journals, [{ id: 'jryj', name: '金融研究', n: 3 }, { id: 'jbf', name: 'Journal of Banking & Finance', n: 1 }])
  assert.deepEqual(author.homeJournals, ['金融研究'])
  assert.deepEqual(author.facets.find((f) => f.key === 'f').values, [{ id: 'asset-pricing', name: '资产定价', n: 3 }, { id: 'credit-banking', name: '银行与信贷', n: 1 }])
  assert.deepEqual(author.partners, [{ name: '李四', n: 2, page: 'li-si-222222' }, { name: '王五', n: 1, page: '' }])
  assert.deepEqual([author.from, author.to], ['2024', '2026'])
  assert.equal(params.title, '张三（厦门大学）的金融期刊论文')
  assert.match(params.description, /^张三（San Zhang），厦门大学经济学院。本站收录其发表在金融研究的 3 篇金融类论文和 1 篇英文期刊论文/)
  assert.ok(!('item' in author.papers[0]), 'the page carries the rows it shows, not the whole papers')
})

test('the English page writes the name in Latin letters and the institution in English where it is known', () => {
  const { file } = fixture()
  const [first, second] = authorRoutes('en', file).map((r) => r.params)
  assert.equal(first.journalAuthor.name, 'San Zhang')
  assert.equal(first.journalAuthor.other, '张三')
  assert.deepEqual(first.journalAuthor.orgs.map((o) => o.name), ['Xiamen University', '中央财经大学金融学院'])
  assert.equal(first.journalAuthor.papers[0].title, 'The Fourth')
  assert.equal(first.journalAuthor.papers[0].original, '第四篇')
  assert.equal(first.journalAuthor.partners[0].name, '李四', 'co-authors are named as the papers name them, like the lines under the papers')
  assert.equal(first.title, 'San Zhang (Xiamen University): papers in finance journals')
  assert.equal(second.title, 'Si Li: papers in finance journals', 'no institution known: the name alone')
})

test('a paper by an author with a page carries the pages in the authors’ order; the others are left as they are', () => {
  const papers = attachAuthorPages(ITEMS, PEOPLE)
  assert.deepEqual(papers[0].ap, ['zhang-san-111111', 'li-si-222222'])
  assert.deepEqual(papers[2].ap, ['', 'zhang-san-111111', 'li-si-222222', '', ''], 'by place among all the authors')
  assert.deepEqual(papers[1].ap, ['zhang-san-111111', ''], 'the overseas paper matched to the author')
  assert.deepEqual(papers[4].ap, ['li-si-222222', ''])
  assert.equal(attachAuthorPages(ITEMS, []), ITEMS, 'nobody has a page: nothing changes')
  const { file, library } = fixture()
  assert.deepEqual(loadJournals(file).items[0].ap, ['zhang-san-111111', 'li-si-222222'])
  assert.deepEqual(journalPapers(file).items[0].ap, ['zhang-san-111111', 'li-si-222222'], 'the list of papers has them too')
  const paper = journalRoutes('zh', file, library)[0].params.journalPaper
  assert.deepEqual(paper.authorPages, ['zhang-san-111111', 'li-si-222222'])
})

test('without authors.json the site builds as before: no author pages, and authors’ names are plain text', () => {
  const { file, library } = fixture({ authors: false })
  assert.deepEqual(loadAuthors(join(file, '..', 'authors.json')), { people: [], byId: new Map() })
  assert.deepEqual(authorRoutes('zh', file), [])
  assert.equal(authorIndex(file).size, 0)
  assert.equal(authorPageContents(['zh', 'en'], file).size, 0)
  assert.ok(loadJournals(file).items.every((it) => !('ap' in it)))
  assert.ok(journalPapers(file).items.every((it) => !('ap' in it)))
  const routes = journalRoutes('zh', file, library)
  assert.equal(routes.length, ITEMS.length)
  assert.ok(routes.every((r) => !('authorPages' in r.params.journalPaper)))
})

test('the author page has its words in both languages', () => {
  const keys = (code) => Object.keys(MESSAGES[code]).filter((k) => k.startsWith('resources.ja')).sort()
  assert.ok(keys('zh').length > 10)
  assert.deepEqual(keys('en'), keys('zh'))
  const view = authorView(PEOPLE[1], { sources: SOURCES, items: ITEMS, tags: TAGS }, 'en')
  assert.equal(MESSAGES.en['resources.jaLead']({ n: view.papers.length, from: view.from, to: view.to, abroad: 0, journals: view.homeJournals }), 'This site lists 3 finance papers by this author in Journal of Financial Research, 2023–2026.')
})
