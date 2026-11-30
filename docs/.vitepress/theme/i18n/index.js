// useI18n(): the current page's language, its text and formatting, and links that stay
// in that language. The language comes from the URL (/en/... is English; see locales.mjs).
//
//   const { t, link, fmt, code, pick } = useI18n()
//   t('radar.dataThrough', { date: fmt.monthDay(d) })
//   link('/arxiv/papers')          -> withBase('/en/arxiv/papers') on English pages
//   pick(paper.tldr_zh, paper.tldr_en)  -> the field for this language, else the Chinese one
import { computed } from 'vue'
import { useRoute, withBase } from 'vitepress'
import { localizePath, splitLocale } from '../../locales.mjs'
import { formatters, translate } from './core.mjs'

/** The site path without the base: '/Introduction-to-Quantitative-Finance/en/x' -> '/en/x'. */
export function sitePath(routePath) {
  const base = withBase('/')
  const p = String(routePath || '/')
  return p.startsWith(base) ? `/${p.slice(base.length)}` : p
}

export function useI18n() {
  const route = useRoute()
  const split = computed(() => splitLocale(sitePath(route.path)))
  const locale = computed(() => split.value.locale)
  const code = computed(() => locale.value.code)
  // Methods read the language on each call, so components that stay mounted across
  // navigation (the header, the footer) follow a language switch.
  const fmt = Object.fromEntries(Object.keys(formatters('zh')).map((name) => [name, (...args) => formatters(code.value)[name](...args)]))
  return {
    locale,
    code,
    /** The page path inside its language, e.g. '/arxiv/papers' on /en/arxiv/papers. */
    path: computed(() => split.value.rest.replace(/\.html$/, '')),
    t: (key, vars) => translate(code.value, key, vars),
    link: (path) => withBase(localizePath(path, code.value)),
    /** Same as link() but without the base (for comparing with route paths). */
    localPath: (path) => localizePath(path, code.value),
    fmt,
    /** Chinese is the data's own language; other languages use their field when present. */
    pick: (zhValue, otherValue) => (code.value !== 'zh' && otherValue ? otherValue : zhValue),
    isZh: computed(() => code.value === 'zh'),
  }
}

export { translate, formatters }
