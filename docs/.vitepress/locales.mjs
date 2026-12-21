// The site's languages, in one place. Used by config.ts (VitePress locales, SEO), the
// theme (useI18n, the language switch) and the build scripts (gen_library.mjs, seo.mjs).
//
// To add a language (see .github/CONTRIBUTING.md, "添加一种新语言"):
//   1. add an entry here; its pages live under docs/<prefix>/;
//   2. add its text to every file in docs/.vitepress/theme/i18n/messages/ (missing text
//      falls back to English, and `npm run test:site` lists what is missing);
//   3. add its sidebar and VitePress labels in config.ts (THEME[code]);
//   4. write its pages under docs/<prefix>/ (same paths as the Chinese pages).
//
// Fields: code (message tables), prefix (URL folder, '' for the root language),
// lang (<html lang>, hreflang), label (switch menu), short (switch button),
// og (og:locale), dir (text direction), regions (country codes whose visitors get this
// language on their first visit; see theme/i18n/firstVisit.js; a country in no list
// gets FALLBACK_CODE).
export const LOCALES = [
  { code: 'zh', prefix: '', lang: 'zh-CN', label: '简体中文', short: '中文', og: 'zh_CN', dir: 'ltr', regions: ['CN', 'HK', 'MO', 'TW'] },
  { code: 'en', prefix: 'en', lang: 'en', label: 'English', short: 'EN', og: 'en_US', dir: 'ltr', regions: [] },
]

// Languages announced but not written yet: the language menu lists them as "coming soon",
// not as links. They are deliberately not in LOCALES: no pages, no URLs, no hreflang and no
// first-visit redirect exist for them. To launch one, move it into LOCALES (steps above).
export const UPCOMING_LOCALES = [
  { lang: 'fr', label: 'Français', dir: 'ltr' },
  { lang: 'es', label: 'Español', dir: 'ltr' },
  { lang: 'ar', label: 'العربية', dir: 'rtl' },
]

export const ROOT_LOCALE = LOCALES[0]
// Text a language has not translated yet is shown in this language, then in the root's.
export const FALLBACK_CODE = 'en'

export const localeByCode = (code) => LOCALES.find((l) => l.code === code) || ROOT_LOCALE

/**
 * Split a site path (without the base) into its language and the path inside it:
 *   '/en/arxiv/papers' -> { locale: en, rest: '/arxiv/papers' }
 *   '/en'              -> { locale: en, rest: '/' }
 *   '/arxiv/'          -> { locale: zh, rest: '/arxiv/' }
 * Also accepts VitePress relativePath values ('en/arxiv/papers.md').
 */
export function splitLocale(path = '/') {
  const p = String(path || '/')
  const lead = p.startsWith('/') ? '/' : ''
  const body = lead ? p.slice(1) : p
  for (const locale of LOCALES) {
    if (!locale.prefix) continue
    if (body === locale.prefix || body.startsWith(`${locale.prefix}/`)) {
      const rest = body.slice(locale.prefix.length + 1)
      return { locale, rest: lead ? `/${rest}` : rest }
    }
  }
  return { locale: ROOT_LOCALE, rest: lead ? `/${body}` : body }
}

/** The same page in another language: localizePath('/arxiv/', 'en') -> '/en/arxiv/'. */
export function localizePath(path, code) {
  const { rest } = splitLocale(path)
  const locale = localeByCode(code)
  if (!locale.prefix) return rest
  return `/${locale.prefix}${rest === '/' ? '/' : rest}`
}

/** VitePress relativePath of the same page in another language ('arxiv/index.md' -> 'en/arxiv/index.md'). */
export function localizeRelativePath(relativePath, code) {
  const { rest } = splitLocale(relativePath)
  const locale = localeByCode(code)
  return locale.prefix ? `${locale.prefix}/${rest}` : rest
}

/** The language for a visitor from `country` (ISO code; '' when unknown): see `regions`. */
export function languageForCountry(country) {
  const c = String(country || '').trim().toUpperCase()
  return (c && LOCALES.find((l) => (l.regions || []).includes(c)))?.code || FALLBACK_CODE
}

const normPage = (p) => p.replace(/\/index$/, '/').replace(/\.html$/, '')

// Pages built from data for every language at once (not listed in `pages`): the static
// paper pages, /arxiv/paper/<id>/ (docs/<lang>/arxiv/paper/[id]/), and the papers by month,
// /arxiv/archive/<yyyy-mm>/ (docs/<lang>/arxiv/archive/[month]/).
export const GENERATED_PAGES = [/^\/arxiv\/paper\/[^/]+\/?$/, /^\/arxiv\/archive\/[^/]+\/?$/]

/**
 * Where page `inside` (a path inside its language, e.g. '/arxiv/papers') lives in language
 * `code`: { path, exists }. `pages` lists each language's pages (config.ts LOCALE_PAGES);
 * when that language lacks the page, path is its home. Paths are without the site base.
 */
export function pageIn(inside, code, pages = {}) {
  const p = normPage(inside || '/')
  const list = pages[code]
  const exists = !list || GENERATED_PAGES.some((re) => re.test(p)) || list.includes(p) || list.includes(p.replace(/\/$/, '')) || list.includes(`${p}/`)
  return { path: localizePath(exists ? p : '/', code), exists }
}
