// First-visit language (docs/.vitepress/theme/i18n/firstVisit.js) and its country rules
// (regions in docs/.vitepress/locales.mjs). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { languageForCountry, pageIn } from '../../../docs/.vitepress/locales.mjs'
import { LANG_KEY, firstVisitLanguage, firstVisitTarget, pathInSite, rememberLanguage } from '../../../docs/.vitepress/theme/i18n/firstVisit.js'

const PAGES = { zh: ['/', '/arxiv/', '/arxiv/papers', '/tutorials/01-capm-beta/'], en: ['/', '/arxiv/', '/arxiv/papers'] }

function storage(init = {}) {
  const data = { ...init }
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v) }, data }
}

function fakeWindow({ path = '/', search = '', hash = '', country = 'US', status = 200, stored = {}, ua = 'Mozilla/5.0', host = 'quant.hfthnu.com', fetchError = false } = {}) {
  const calls = { fetch: [], replace: [] }
  return {
    calls,
    localStorage: storage(stored),
    sessionStorage: storage(),
    navigator: { userAgent: ua },
    location: { pathname: path, search, hash, hostname: host, replace: (url) => calls.replace.push(url) },
    fetch: async (url) => {
      calls.fetch.push(url)
      if (fetchError) throw new Error('offline')
      return { ok: status === 200, json: async () => ({ country }) }
    },
  }
}

test('country -> language', () => {
  for (const c of ['CN', 'HK', 'MO', 'TW', 'cn']) assert.equal(languageForCountry(c), 'zh', c)
  for (const c of ['US', 'SG', 'GB', 'JP', '', null]) assert.equal(languageForCountry(c), 'en', String(c))
})

test('pageIn: same page when it exists, else that language home', () => {
  assert.deepEqual(pageIn('/arxiv/papers', 'en', PAGES), { path: '/en/arxiv/papers', exists: true })
  assert.deepEqual(pageIn('/tutorials/01-capm-beta/', 'en', PAGES), { path: '/en/', exists: false })
  assert.deepEqual(pageIn('/arxiv/papers.html', 'zh', PAGES), { path: '/arxiv/papers', exists: true })
})

test('firstVisitTarget', () => {
  assert.deepEqual(firstVisitTarget({ country: 'US', path: '/arxiv/', pages: PAGES }), { code: 'en', target: { path: '/en/arxiv/', exists: true } })
  assert.deepEqual(firstVisitTarget({ country: 'CN', path: '/en/arxiv/', pages: PAGES }), { code: 'zh', target: { path: '/arxiv/', exists: true } })
  assert.deepEqual(firstVisitTarget({ country: 'CN', path: '/arxiv/', pages: PAGES }), { code: 'zh', target: null })
  assert.deepEqual(firstVisitTarget({ country: '', path: '/en/', pages: PAGES }), { code: 'en', target: null })
})

test('pathInSite strips the base', () => {
  assert.equal(pathInSite('/en/arxiv/', '/'), '/en/arxiv/')
  assert.equal(pathInSite('/Introduction-to-Quantitative-Finance/en/arxiv/', '/Introduction-to-Quantitative-Finance/'), '/en/arxiv/')
  assert.equal(pathInSite('/library/reports', '/'), '/library/reports')
})

test('first visit from abroad: same page in English, query kept, choice stored', async () => {
  const win = fakeWindow({ path: '/arxiv/papers', search: '?q=llm', hash: '#top', country: 'US' })
  assert.equal(await firstVisitLanguage({ base: '/', pages: PAGES, win }), '/en/arxiv/papers?q=llm#top')
  assert.deepEqual(win.calls.fetch, ['/api/geo'])
  assert.deepEqual(win.calls.replace, ['/en/arxiv/papers?q=llm#top'])
  assert.equal(win.localStorage.data[LANG_KEY], 'en')
})

test('first visit from China on an English page goes to Chinese; an untranslated page stays', async () => {
  const win = fakeWindow({ path: '/en/arxiv/', country: 'CN' })
  assert.equal(await firstVisitLanguage({ base: '/', pages: PAGES, win }), '/arxiv/')
  const lecture = fakeWindow({ path: '/tutorials/01-capm-beta/', search: '?x=1', country: 'SG' })
  assert.equal(await firstVisitLanguage({ base: '/', pages: PAGES, win: lecture }), null)
  assert.deepEqual(lecture.calls.replace, [])
  assert.equal(lecture.localStorage.data[LANG_KEY], 'en', 'the choice is still stored')
})

test('already in the right language: no move, choice stored', async () => {
  const win = fakeWindow({ path: '/', country: 'CN' })
  assert.equal(await firstVisitLanguage({ base: '/', pages: PAGES, win }), null)
  assert.deepEqual(win.calls.replace, [])
  assert.equal(win.localStorage.data[LANG_KEY], 'zh')
})

test('never again after the first decision or a switch click', async () => {
  const win = fakeWindow({ path: '/', country: 'US', stored: { [LANG_KEY]: 'zh' } })
  assert.equal(await firstVisitLanguage({ base: '/', pages: PAGES, win }), null)
  assert.deepEqual(win.calls.fetch, [], 'does not even ask the server')
  const s = storage()
  rememberLanguage('en', s)
  assert.equal(s.data[LANG_KEY], 'en')
})

test('bots, the GitHub Pages mirror and failed lookups never switch', async () => {
  for (const ua of ['Mozilla/5.0 (compatible; Googlebot/2.1)', 'Baiduspider', 'bingbot/2.0', 'HeadlessChrome', 'Mozilla/5.0 (compatible; Google-InspectionTool/1.0)']) {
    const win = fakeWindow({ ua, country: 'US' })
    assert.equal(await firstVisitLanguage({ base: '/', pages: PAGES, win }), null, ua)
    assert.deepEqual(win.calls.fetch, [], ua)
  }
  const mirror = fakeWindow({ host: 'barca0412.github.io', path: '/Introduction-to-Quantitative-Finance/', country: 'US' })
  assert.equal(await firstVisitLanguage({ base: '/Introduction-to-Quantitative-Finance/', pages: PAGES, win: mirror }), null)
  for (const opts of [{ status: 404 }, { fetchError: true }]) {
    const win = fakeWindow({ country: 'US', ...opts })
    assert.equal(await firstVisitLanguage({ base: '/', pages: PAGES, win }), null)
    assert.equal(win.localStorage.data[LANG_KEY], undefined, 'nothing stored, so a later visit can try again')
    assert.equal(win.sessionStorage.data['iqf-lang-tried'], '1', 'but not again this session')
  }
})

test('blocked storage: never switch', async () => {
  const win = fakeWindow({ country: 'US' })
  win.localStorage = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.equal(await firstVisitLanguage({ base: '/', pages: PAGES, win }), null)
  assert.deepEqual(win.calls.replace, [])
})

test('the base is used for the lookup and the move', async () => {
  const win = fakeWindow({ path: '/sub/arxiv/', country: 'US', host: 'example.org' })
  assert.equal(await firstVisitLanguage({ base: '/sub/', pages: PAGES, win }), '/sub/en/arxiv/')
  assert.deepEqual(win.calls.fetch, ['/sub/api/geo'])
})
