import { METHOD_ROUTES } from '../../../scripts/site/routes.mjs'
import { localizePath, splitLocale } from '../locales.mjs'
// '/wiki/factors/index.html', '/wiki/factors/' and '/wiki/factors' all -> '/wiki/factors'.
// Works inside any language folder: '/en/wiki/factors' -> '/en/resources/method-factors'.
// Kept outside tutorials.data.js: a data loader only exposes `data` to the client.
export function normalizePath(path) {
  const normalized = String(path || '')
    .replace(/[?#].*$/, '')
    .replace(/(index)?\.(html|md)$/, '')
    .replace(/\/+$/, '') || '/'
  const { locale, rest } = splitLocale(normalized)
  const mapped = METHOD_ROUTES[rest] || rest
  return localizePath(mapped, locale.code).replace(/\/+$/, '') || '/'
}

// Pages that exist in each language (built in config.ts); undefined outside the site build.
const localePages = () => (typeof __LOCALE_PAGES__ === 'object' && __LOCALE_PAGES__ ? __LOCALE_PAGES__ : null)

/**
 * How to show one lecture (an entry of tutorials.data.js) on a page in language `code`.
 * Lectures are written in Chinese. Until a lecture has a page in that language, its link
 * goes to the Chinese page and `inChinese` is true. Its title and description use
 * `title_en` / `description_en` from the `tutorial:` frontmatter when present; otherwise
 * they stay Chinese and `titleLang` / `descriptionLang` say so (for the lang attribute).
 * Returns `href` without the base: pass it through withBase().
 */
export function lectureView(t, code = 'zh') {
  const zh = code === 'zh'
  const list = localePages()?.[code]
  const translated = !zh && Boolean(list?.includes(t.url))
  const title = !zh && t.title_en ? t.title_en : t.title
  const description = !zh && t.description_en ? t.description_en : t.description
  return {
    href: translated ? localizePath(t.url, code) : t.url,
    inChinese: !zh && !translated,
    title,
    titleLang: !zh && !t.title_en ? 'zh' : undefined,
    description,
    descriptionLang: !zh && !t.description_en ? 'zh' : undefined,
    // Prerequisites and data: English when the frontmatter has them (prerequisites_en, data_en).
    prerequisites: !zh && t.prerequisites_en ? t.prerequisites_en : t.prerequisites,
    data: !zh && t.data_en ? t.data_en : t.data,
    metaLang: !zh && !(t.prerequisites_en && t.data_en) ? 'zh' : undefined,
    // Title without its "实战一：" / "Lecture 1:" number.
    shortTitle: title.replace(/^实战[一二三四五六七八九十]+[：:]\s*/, '').replace(/^Lecture\s+\d+[：:]\s*/i, ''),
  }
}

// Lecture and method-note levels are written in Chinese in the frontmatter; these are
// their 'tutorials.*' message keys. Other values (already translated) are shown as they are.
const LEVEL_KEYS = { 入门: 'tutorials.levelBeginner', 进阶: 'tutorials.levelIntermediate', 高级: 'tutorials.levelAdvanced' }
/** The level in the page's language: levelText('入门', t) -> 'Beginner' on English pages. */
export const levelText = (level, t) => (LEVEL_KEYS[level] ? t(LEVEL_KEYS[level]) : level || '')
