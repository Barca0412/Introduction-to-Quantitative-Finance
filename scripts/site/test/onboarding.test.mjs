// The three pages after the first sign-in (theme/components/auth/purposes.mjs) and the "not open yet"
// countdown (skillsSoon.mjs). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PURPOSES, PURPOSE_IDS, ROLE_IDS, ROLE_FEEDS, OTHER, presetTopics, presetFeeds, presetFollows, suggestedTopics, addTopic, withRoleFeeds, cleanDetail } from '../../../docs/.vitepress/theme/components/auth/purposes.mjs'
import { feeds, channels, currentFeeds } from '../../../docs/.vitepress/theme/components/auth/preferences.mjs'
import { NEWS_KINDS } from '../../../docs/.vitepress/theme/components/news/newsText.mjs'
import { REQUEST_KINDS } from '../../../agent/account.mjs'
import { skillsSoon, skillsLiveAt, countdownParts } from '../../../docs/.vitepress/theme/components/auth/skillsSoon.mjs'
import { packs } from '../../../agent/reader-skills.mjs'
import { PURPOSES as STORED, ROLES, cleanSettings } from '../../../agent/account.mjs'
import { MESSAGES } from '../../../docs/.vitepress/theme/i18n/messages/index.mjs'

const AUTH = new URL('../../../docs/.vitepress/theme/components/auth/', import.meta.url).pathname
const DOMAINS = ['asset-pricing', 'trading', 'portfolio-risk', 'derivatives', 'credit-banking', 'corporate-finance', 'fin-nlp', 'crypto-defi', 'macro-policy', 'insurance-household', 'market-structure']
const TASKS = ['forecasting', 'pricing', 'decision', 'signal-mining', 'understanding', 'risk-assessment', 'generation', 'simulation', 'multi-task']

test('purposes are the skill packs plus learning, and what the page stores is what the account service accepts', () => {
  assert.deepEqual(PURPOSE_IDS, [...packs.slice(1).map((p) => p.id), 'learning'])
  assert.deepEqual(PURPOSE_IDS, STORED)
  for (const role of ROLE_IDS) assert.ok(ROLES.includes(role), role)
  // Every option of every question at once, with the reader's own words next to 其他.
  const all = Object.fromEntries(PURPOSES.map((p) => [p.id, Object.fromEntries(p.questions.flatMap((q) => [[q.id, q.options.map((o) => o.id)], [q.id + '_other', '外汇']]))]))
  for (const three of [PURPOSE_IDS.slice(0, 3), PURPOSE_IDS.slice(2)]) {
    const detail = cleanDetail(three, all)
    assert.deepEqual(Object.keys(detail), three)
    assert.deepEqual(cleanSettings({ purposes: three, purpose_detail: detail, purpose_note: '做金融科技报道' }).purpose_detail, detail)
  }
})

test('every option points at topics, digest sections, journal groups and conferences that exist; every question ends with 其他', () => {
  const topicOk = (k) => (k.startsWith('d:') ? DOMAINS.includes(k.slice(2)) : k.startsWith('t:') && TASKS.includes(k.slice(2)))
  const feedIds = feeds.map((f) => f.id)
  const events = JSON.parse(readFileSync(new URL('../../../data/events/events.json', import.meta.url), 'utf8'))
  const shorts = new Set((Array.isArray(events) ? events : Object.values(events).find(Array.isArray)).map((e) => e.short))
  const check = (x, where) => {
    for (const k of x.topics || []) assert.ok(topicOk(k), where + ' topic ' + k)
    for (const f of x.feeds || []) assert.ok(feedIds.includes(f), where + ' feed ' + f)
    for (const j of x.journals || []) assert.ok(['cn', 'overseas'].includes(j), where + ' journals ' + j)
    for (const e of x.events || []) assert.ok(e.startsWith('@') ? shorts.has(e.slice(1)) : ['finance', 'aifin', 'cs'].includes(e), where + ' event ' + e)
    assert.ok(x.zh && x.en, where + ' has both names')
  }
  for (const p of PURPOSES) {
    check(p, p.id)
    assert.ok(p.questions.length >= 2 && p.questions.length <= 3)
    for (const q of p.questions) {
      assert.equal(q.options.at(-1).id, OTHER)
      assert.equal(Boolean(q.hintZh), Boolean(q.hintEn))
      assert.match(q.id, /^[a-z][a-z_]{0,23}$/)
      for (const o of q.options) { check(o, p.id + '.' + q.id + '.' + o.id); assert.match(o.id, /^[a-z0-9][a-z0-9-]{0,39}$/) }
    }
  }
  for (const [role, list] of Object.entries(ROLE_FEEDS)) { assert.ok(ROLE_IDS.includes(role)); for (const f of list) assert.ok(feedIds.includes(f)) }
})

test('what is picked first: topics in the order of the purposes and never more than nine, sections once each', () => {
  assert.deepEqual(presetTopics([], {}), [])
  assert.deepEqual(presetTopics(['learning'], {}), [])
  assert.deepEqual(presetTopics(['quant'], {}), ['d:trading', 'd:portfolio-risk', 't:signal-mining'])
  // The example of the design: research and quant, options, daily, factors and portfolio.
  const detail = { quant: { asset: ['a-share', 'options', 'other'], freq: ['daily'], stage: ['factor', 'portfolio'] }, empirical: { field: ['finance'], reads: ['cn-journals', 'en-journals'], doing: ['thesis'] } }
  assert.deepEqual(presetTopics(['quant', 'empirical'], detail),
    ['d:asset-pricing', 'd:corporate-finance', 'd:macro-policy', 'd:trading', 'd:portfolio-risk', 't:signal-mining', 'd:derivatives'])
  assert.deepEqual(presetFeeds(['quant', 'empirical'], detail), ['journals', 'conference', 'scholar', 'events', 'radar', 'reports', 'overseas', 'repro'])
  const everything = Object.fromEntries(PURPOSES.map((p) => [p.id, Object.fromEntries(p.questions.map((q) => [q.id, q.options.map((o) => o.id)]))]))
  assert.equal(presetTopics(['empirical', 'quant', 'ai'], everything).length, 9)
  // Answers under a purpose that is not chosen change nothing.
  assert.deepEqual(presetTopics(['learning'], detail), [])
  assert.deepEqual(presetFeeds(['learning'], detail), ['tutorials', 'radar'])
})

test('journals and conferences followed first; a reader who already has topics is only offered more', () => {
  const data = { journals: [{ id: 'jjyj', group: 'cn' }, { id: 'glsj' }, { id: 'jf', group: 'overseas' }],
    events: [{ id: 'afa-2027', short: 'AFA', field: 'finance', type: 'conference' }, { id: 'iqc-2027', short: 'IQC', field: 'finance', type: 'competition' },
      { id: 'icaif-2027', short: 'ICAIF', field: 'aifin', type: 'conference' }, { id: 'neurips-2027', short: 'NeurIPS', field: 'cs', type: 'conference' }, { id: 'acl-2027', short: 'ACL', field: 'cs', type: 'conference' }] }
  assert.deepEqual(presetFollows(['quant'], {}, data), { journals: [], events: [] })
  assert.deepEqual(presetFollows(['empirical'], { empirical: { field: ['finance'] } }, data), { journals: ['jjyj', 'glsj', 'jf'], events: ['afa-2027'] })
  assert.deepEqual(presetFollows(['empirical'], { empirical: { field: ['finance'], reads: ['en-journals'] } }, data), { journals: ['jf'], events: ['afa-2027'] })
  assert.deepEqual(presetFollows(['empirical'], { empirical: { field: ['cs'], doing: ['submit-conference'] } }, data).events, ['afa-2027', 'icaif-2027', 'neurips-2027', 'acl-2027'])
  assert.deepEqual(presetFollows(['ai'], { ai: { venues: ['ml', 'aifin'] } }, data), { journals: [], events: ['icaif-2027', 'neurips-2027'] })
  assert.deepEqual(presetFollows(['ai'], { ai: { venues: ['ml'] } }), { journals: [], events: [] })
  // An old subscriber keeps their own topics; the purpose only suggests rows and columns they do not have.
  const mine = ['d:asset-pricing', 'd:trading', 'd:derivatives|t:pricing']
  assert.deepEqual(suggestedTopics(['quant'], {}, mine), ['d:portfolio-risk', 't:signal-mining'])
  assert.deepEqual(addTopic(mine, 'd:derivatives'), ['d:asset-pricing', 'd:trading', 'd:derivatives'])
  assert.deepEqual(addTopic(mine, 't:pricing'), ['d:asset-pricing', 'd:trading', 't:pricing'])
  assert.equal(addTopic(mine, 'd:trading'), mine)
  const full = DOMAINS.slice(0, 9).map((d) => 'd:' + d)
  assert.equal(addTopic(full, 't:pricing'), full)
  assert.deepEqual(withRoleFeeds(['radar'], 'student'), ['radar', 'events', 'tutorials'])
  assert.deepEqual(withRoleFeeds(['radar'], 'other'), ['radar'])
  assert.deepEqual(withRoleFeeds(['radar'], ''), ['radar'])
})

test('answers are stored only for chosen purposes and known options; own words only next to 其他', () => {
  assert.deepEqual(cleanDetail(['quant'], { quant: { asset: ['options', 'nope', 'other'], asset_other: '  外汇  ', freq: [], freq_other: 'x', stage: ['factor'], stage_other: 'not kept' }, ai: { object: ['llm'] } }),
    { quant: { asset: ['options', 'other'], asset_other: '外汇', stage: ['factor'] } })
  assert.deepEqual(cleanDetail([], { quant: { asset: ['options'] } }), {})
  assert.equal(cleanDetail(['quant'], { quant: { asset: ['other'], asset_other: '字'.repeat(80) } }).quant.asset_other.length, 30)
})

test('the countdown of what is not open yet: off unless the build says so, three days by default, never below zero', () => {
  assert.equal(skillsSoon, false)
  assert.ok(Math.abs(skillsLiveAt - (Date.now() + 3 * 86400000)) < 60000)
  const at = Date.parse('2027-01-04T00:00:00Z')
  assert.deepEqual(countdownParts(at, Date.parse('2027-01-01T00:00:00Z')), { days: 3, hours: 0, minutes: 0 })
  assert.deepEqual(countdownParts(at, Date.parse('2027-01-01T09:54:30Z')), { days: 2, hours: 14, minutes: 6 })
  assert.deepEqual(countdownParts(at, at - 1000), { days: 0, hours: 0, minutes: 1 })
  assert.equal(countdownParts(at, at), null)
  assert.equal(countdownParts(at, at + 5000), null)
  assert.equal(countdownParts(NaN, at), null)
})

test('the new pages keep to the house rules: no colour bars on an edge, no gradients, no up-right arrows, no monospace', () => {
  for (const name of ['Onboarding.vue', 'RequestForm.vue', 'RequestEntry.vue', 'SkillsSoon.vue']) {
    const source = readFileSync(AUTH + name, 'utf8')
    assert.doesNotMatch(source, /border-(?:left|inline-start)\s*:/, name)
    assert.doesNotMatch(source, /border-(?:top|block-start)\s*:\s*[2-9]px/, name)
    assert.doesNotMatch(source, /gradient\(|↗|monospace|::before/, name)
    assert.doesNotMatch(source, /QuantsPlaybook|wvelong/i, name)
  }
  // The roles and the request prompt have their words in both languages.
  for (const lang of ['zh', 'en']) for (const key of [...ROLE_IDS, 'industry', 'promptTitle_request', 'prompt_request', 'requestDaily', 'requestOpen', 'requestLocked', 'requestInvalid']) assert.ok(MESSAGES[lang]['auth.' + key], lang + ' auth.' + key)
})

test('digest sections: news by its five kinds; sections stored before 12-29 are read as what they became', () => {
  const ids = feeds.map((f) => f.id)
  for (const kind of NEWS_KINDS) assert.ok(ids.includes('news-' + kind), kind)
  assert.ok(!channels.some((group) => group.id === 'capital'))
  for (const old of ['funding', 'ma', 'funds', 'business', 'regulation', 'news']) assert.ok(!ids.includes(old), old)
  assert.deepEqual(currentFeeds(['radar', 'funding', 'ma', 'business']), ['radar', 'news-capital', 'news-product'])
  assert.deepEqual(currentFeeds(['news']), NEWS_KINDS.map((kind) => 'news-' + kind))
  assert.deepEqual(currentFeeds(['regulation', 'gone', 'events']), ['news-regulation', 'events'])
  assert.deepEqual(currentFeeds(undefined), [])
  assert.deepEqual(cleanSettings({ feeds: currentFeeds(['news']) }).feeds.length, 5)
})

test('the overview keeps only blocks the page has; the two site kinds of a request are accepted', () => {
  assert.deepEqual(cleanSettings({ overview: ['updates', 'news'] }), { overview: ['updates', 'news'] })
  assert.deepEqual(cleanSettings({ overview: [] }), { overview: [] })
  assert.throws(() => cleanSettings({ overview: ['updates', 'ads'] }), { error: 'settings_invalid' })
  assert.throws(() => cleanSettings({ overview: 'updates' }), { error: 'settings_invalid' })
  // the order is the reader's own; which blocks are in the wide column is kept beside it
  assert.deepEqual(cleanSettings({ overview: ['news', 'saved', 'updates'], overview_left: ['news', 'saved'] }), { overview: ['news', 'saved', 'updates'], overview_left: ['news', 'saved'] })
  assert.throws(() => cleanSettings({ overview_left: ['ads'] }), { error: 'settings_invalid' })
  // requests.mjs needs the browser's build to load, so its kinds are read from the source
  const kinds = [...readFileSync(AUTH + 'requests.mjs', 'utf8').matchAll(/^  \['([a-z]+)', '/gm)].map((m) => m[1])
  assert.deepEqual(kinds.sort(), [...REQUEST_KINDS].sort())
})

test('every question under a purpose can be answered with 其他, so asking for one answer never traps a reader', () => {
  for (const p of PURPOSES) for (const q of p.questions) assert.ok(q.options.some((x) => x.id === OTHER), p.id + '.' + q.id)
})

test('no native drop-downs in the sign-in, onboarding and account pages', () => {
  for (const name of ['Onboarding.vue', 'AccountHome.vue', 'LoginForm.vue', 'RequestForm.vue']) assert.doesNotMatch(readFileSync(AUTH + name, 'utf8'), /<select\b/, name)
})

test('开源与数据 wishes: every item has an id of its own and both languages; a browser keeps only ids that exist', async () => {
  const { WISHES, WISH_IDS, keptWishes } = await import('../../../docs/.vitepress/theme/components/openWishes.mjs')
  assert.deepEqual(Object.keys(WISHES), ['repro', 'data', 'factors'])
  assert.equal(new Set(WISH_IDS).size, WISH_IDS.length)
  for (const row of Object.values(WISHES).flat()) { assert.equal(row.length, 5); for (const text of row) assert.ok(text && typeof text === 'string') }
  assert.deepEqual(keptWishes(['data-ashare', 'gone', 'data-ashare']), ['data-ashare'])
  assert.deepEqual(keptWishes('x'), [])
})
