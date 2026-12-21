import test from 'node:test'
import assert from 'node:assert/strict'
import { sectionPath, canWarm, sharedLoader, installNavigation, IDLE_WARM } from '../../../docs/.vitepress/theme/navigation.mjs'
import summary, { browserCatalog, reportCatalog, paperCatalog, journalPapers, overseasCatalog, opensourceCatalog } from '../../../docs/.vitepress/theme/library.data.js'
import reports from '../../../docs/.vitepress/theme/libraryReports.data.js'
import papers from '../../../docs/.vitepress/theme/libraryPapers.data.js'
import news from '../../../docs/.vitepress/theme/news.data.js'

const origin = 'https://example.org'

test('section lookup respects both site roots, locale, trailing slash, query and anchor', () => {
  assert.equal(sectionPath('/library/?q=ETF#results', '/', origin), '/library/')
  assert.equal(sectionPath(origin + '/repo/en/library/papers.html', '/repo/', origin), '/library/papers')
  assert.equal(sectionPath('/repo/en/', '/repo/', origin), '/')
  assert.equal(sectionPath('/repo/en/contact#join', '/repo/', origin), '/contact')
  assert.equal(sectionPath('/other/library/', '/repo/', origin), null)
  assert.equal(sectionPath('https://example.net/library/', '/', origin), null)
})

test('speculation is disabled on metered and slow connections', () => {
  for (const effectiveType of ['3g', '2g', 'slow-2g']) assert.equal(canWarm({ effectiveType }), false)
  assert.equal(canWarm({ saveData: true, effectiveType: '4g' }), false)
  assert.equal(canWarm({ effectiveType: '4g' }), true)
  assert.equal(canWarm(undefined), true)
})

test('intent, navigation and rendering reuse work, but failed imports can retry', async () => {
  let calls = 0
  const load = sharedLoader(async () => {
    if (++calls === 1) throw new Error('offline')
    return 'ready'
  })
  const pending = load()
  assert.equal(load(), pending)
  await assert.rejects(pending, /offline/)
  assert.deepEqual(await Promise.all([load(), load()]), ['ready', 'ready'])
  assert.equal(await load(), 'ready')
  assert.equal(calls, 2)
})

test('library tabs keep the same counts while shipping independent data', () => {
  const lib = summary.load()
  const overseas = overseasCatalog()
  assert.deepEqual(lib.counts, {
    reports: reportCatalog().items.length,
    papers: journalPapers().items.length || paperCatalog().items.length,
    overseas: overseas.research.items.length || overseas.items.length,
    opensource: opensourceCatalog().items.length,
  })
  assert.deepEqual(Object.keys(lib).sort(), ['conferences', 'counts', 'hosting', 'research', 'siteOrigin'])
  assert.equal(reports.load().items.length, lib.counts.reports)
  const view = papers.load()
  assert.equal(view.journals.items.length || view.files.items.length, lib.counts.papers)
})

test('only hosted files omit the redundant remote URL, preserving original source records', () => {
  const record = { p: 'a.pdf', u: 'https://example.org/a', h: true, c: ['code'] }
  const { items } = browserCatalog({ items: [record, { ...record, h: false }] })
  assert.equal(items[0].u, undefined)
  assert.equal(items[0].p, record.p)
  assert.deepEqual(items[0].c, ['code'])
  assert.equal(items[1].u, 'https://example.org/a')
  assert.equal(record.u, items[1].u)
})

test('news landing pages do not repeat issue sections alongside the daily list', () => {
  for (const index of Object.values(news.load())) {
    assert.equal(index.current?.sections, undefined)
    assert.ok(Array.isArray(index.days))
    if (index.current) assert.ok(Array.isArray(index.current.top))
  }
})

test('warm only main views on idle and keep the latest navigation pending during rapid clicks', async () => {
  const listeners = {}, queue = [], calls = [], pending = [], tracked = []
  const win = {
    location: { origin, href: origin + '/en/' },
    document: { readyState: 'complete', addEventListener(type, fn) { listeners[type] = fn } },
    navigator: { connection: { saveData: false } },
    requestIdleCallback(fn) { queue.push(fn) },
  }
  const router = { route: { component: {} }, onAfterRouteChanged: to => tracked.push(to) }
  const paths = ['/library/', '/arxiv/', '/news/', '/agent/', '/tutorials/', '/contact']
  const loaders = Object.fromEntries([...paths, '/library/papers'].map(path => [path, async () => { calls.push(path) }]))
  installNavigation(router, '/', loaders, value => pending.push(value), win)
  while (queue.length) await queue.shift()()
  assert.deepEqual(calls, paths)
  const anchor = { href: origin + '/en/news/', contains: () => false, hasAttribute: () => false }
  const event = { target: { closest: () => anchor }, type: 'focusin' }
  listeners.focusin(event)
  win.navigator.connection.saveData = true
  listeners.pointerdown(event)
  assert.deepEqual(calls.slice(paths.length), ['/news/'])

  let release
  loaders['/library/'] = () => new Promise(resolve => { release = resolve })
  router.onBeforePageLoad('/library/')
  router.onAfterRouteChanged('/library/')
  router.onBeforePageLoad('/agent/')
  release()
  await Promise.resolve()
  assert.equal(pending.at(-1), true)
  router.onAfterRouteChanged('/agent/')
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(pending.at(-1), false)
  assert.deepEqual(tracked, ['/library/', '/agent/'])
})

test('the atlas view warms on intent only, and an earlier page hook can still cancel', async () => {
  const listeners = {}, queue = [], calls = []
  const win = {
    location: { origin, href: origin + '/' },
    document: { readyState: 'complete', addEventListener(type, fn) { listeners[type] = fn } },
    navigator: {},
    requestIdleCallback(fn) { queue.push(fn) },
  }
  const seen = []
  const router = { route: { component: {} }, onBeforePageLoad: href => { seen.push(href); return href !== '/blocked/' } }
  const loaders = Object.fromEntries([...IDLE_WARM, '/atlas/'].map(path => [path, async () => { calls.push(path) }]))
  const pending = []
  installNavigation(router, '/', loaders, value => pending.push(value), win)
  while (queue.length) await queue.shift()()
  assert.deepEqual(calls, IDLE_WARM)
  assert.ok(!calls.includes('/atlas/'))
  const anchor = { href: origin + '/atlas/', contains: () => false, hasAttribute: () => false }
  listeners.pointerdown({ target: { closest: () => anchor }, type: 'pointerdown' })
  assert.equal(calls.at(-1), '/atlas/')
  assert.equal(await router.onBeforePageLoad('/blocked/'), false)
  assert.deepEqual(pending, [])
  await router.onBeforePageLoad('/atlas/')
  assert.deepEqual(seen, ['/blocked/', '/atlas/'])
  assert.deepEqual(pending, [true])
})
