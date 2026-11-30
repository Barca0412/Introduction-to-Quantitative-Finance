// Site languages (docs/.vitepress/locales.mjs) and the theme's text tables
// (docs/.vitepress/theme/i18n/). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LOCALES, localizePath, localizeRelativePath, splitLocale } from '../../../docs/.vitepress/locales.mjs'
import { formatters, missingKeys, translate } from '../../../docs/.vitepress/theme/i18n/core.mjs'
import { MESSAGES } from '../../../docs/.vitepress/theme/i18n/messages/index.mjs'

const THEME = new URL('../../../docs/.vitepress/theme/', import.meta.url).pathname

test('paths: split and localize', () => {
  assert.equal(splitLocale('/en/arxiv/papers').locale.code, 'en')
  assert.equal(splitLocale('/en/arxiv/papers').rest, '/arxiv/papers')
  assert.equal(splitLocale('/en').rest, '/')
  assert.equal(splitLocale('/en/').rest, '/')
  assert.equal(splitLocale('/arxiv/').locale.code, 'zh')
  assert.equal(splitLocale('/english-page').locale.code, 'zh', 'a prefix only counts as a whole folder')
  assert.equal(splitLocale('en/resources/index.md').rest, 'resources/index.md')
  assert.equal(localizePath('/arxiv/', 'en'), '/en/arxiv/')
  assert.equal(localizePath('/', 'en'), '/en/')
  assert.equal(localizePath('/en/about', 'zh'), '/about')
  assert.equal(localizePath('/en/about', 'en'), '/en/about')
  assert.equal(localizeRelativePath('arxiv/index.md', 'en'), 'en/arxiv/index.md')
  assert.equal(localizeRelativePath('en/about.md', 'zh'), 'about.md')
  assert.equal(new Set(LOCALES.map((l) => l.prefix)).size, LOCALES.length)
})

test('translate: placeholders, functions and fallback', () => {
  assert.equal(translate('en', 'radar.dataThrough', { date: '26 Nov' }), 'Data through 26 Nov')
  assert.equal(translate('zh', 'radar.dataThrough', { date: '11 月 26 日' }), '数据截至 11 月 26 日')
  // A language without the key gets English.
  assert.equal(translate('ja', 'site.navHome'), 'Home')
})

test('formatters', () => {
  const zh = formatters('zh')
  const en = formatters('en')
  assert.equal(zh.monthDay('2026-11-26'), '11 月 26 日')
  assert.equal(en.monthDay('2026-11-26'), '26 Nov')
  assert.equal(en.date('2026-11-26'), '26 Nov 2026')
  assert.equal(zh.weekday('2026-11-26'), '周四')
  assert.equal(en.weekday('2026-11-26'), 'Thu')
  assert.equal(en.month('2026-11'), 'Nov 2026')
  assert.equal(zh.month('2026-11'), '2026 年 11 月')
  assert.equal(en.number(34461), '34,461')
  assert.equal(en.list(['a', 'b']), 'a, b')
  assert.equal(zh.list(['甲', '乙']), '甲、乙')
})

test('every language has every message', () => {
  for (const l of LOCALES) assert.deepEqual(missingKeys(l.code), [], `${l.code} is missing text`)
  // No language has keys the Chinese table does not have (usually a typo).
  for (const l of LOCALES) {
    const extra = Object.keys(MESSAGES[l.code] || {}).filter((key) => !(key in MESSAGES.zh))
    assert.deepEqual(extra, [], `${l.code} has keys Chinese does not`)
  }
})

function sources(dir) {
  const out = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (e.name !== 'i18n') out.push(...sources(join(dir, e.name))) }
    else if (/\.(vue|js|mjs)$/.test(e.name)) out.push(join(dir, e.name))
  }
  return out
}

test('every t(\'area.key\') used in the theme exists', () => {
  const missing = []
  for (const file of sources(THEME)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/\bt\(\s*['"]([a-zA-Z]+\.[a-zA-Z0-9_.]+)['"]/g)) {
      if (!(m[1] in MESSAGES.zh)) missing.push(`${file.slice(THEME.length)}: ${m[1]}`)
    }
  }
  assert.deepEqual(missing, [])
})
