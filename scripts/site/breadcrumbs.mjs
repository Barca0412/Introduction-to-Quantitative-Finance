// Breadcrumb for a page's structured data (BreadcrumbList): home › section › section page › this page,
// from the same section list as the header and the section bar (theme/sections.mjs), with the
// header's names (i18n/messages/site.mjs), so the structured data follows the site's structure.
import { SECTIONS, sectionOf, isCurrentItem } from '../../docs/.vitepress/theme/sections.mjs'
import SITE_TEXT from '../../docs/.vitepress/theme/i18n/messages/site.mjs'
import { localizePath } from '../../docs/.vitepress/locales.mjs'
import { newsIndexed } from '../../docs/.vitepress/theme/components/news/newsText.mjs'

// Detail pages the section bar does not mark but that belong to one of its pages:
// a top-conference paper (/paper/<slug>/) belongs to the conference papers.
const EXTRA_ITEMS = [[/^\/paper\/[^/]+\/?$/, '/library/conferences']]

// A section whose own page is kept out of search in a language is not a crumb there: the English
// news page is noindex (newsText.mjs), so English regulation and events pages go home › page.
const SECTION_INDEXED = { news: (code) => newsIndexed(code) }

const words = (code) => SITE_TEXT[code] || SITE_TEXT.en
const trim = (p) => p.replace(/\/$/, '')

/**
 * The breadcrumb of the page at `inside` (the path inside its language, without the leading slash,
 * as transformHead has it: '' for home, 'arxiv/paper/2611.17072/', 'about').
 * Returns [{ name, path }], path being the site path in that language ('/en/research/').
 * Pages outside the sections (about, contact) get home › page; home itself gets [].
 */
export function breadcrumbOf(inside, code, pageTitle) {
  const path = `/${inside}`
  if (path === '/') return []
  const w = words(code)
  const crumbs = [{ name: w.siteName, path: localizePath('/', code) }]
  const add = (name, href) => {
    if (crumbs.some((c) => trim(c.path) === trim(localizePath(href, code)))) return
    crumbs.push({ name, path: localizePath(href, code) })
  }
  const id = sectionOf(path)
  const section = SECTIONS.find((s) => s.id === id)
  if (section && (SECTION_INDEXED[section.id]?.(code) ?? true)) {
    add(w[section.key], section.href)
    const items = (section.groups || []).flatMap((g) => g.items).filter(([, href]) => href)
    const extra = EXTRA_ITEMS.find(([re]) => re.test(path))?.[1]
    const item = items.find(([, href]) => href === extra) || items.find(([, href]) => isCurrentItem(href, path))
    if (item) add(w[item[0]], item[1])
  }
  // The page itself, unless it is the last crumb already (a section page or its overview).
  if (trim(crumbs[crumbs.length - 1].path) !== trim(localizePath(path, code))) {
    crumbs.push({ name: pageTitle, path: localizePath(path, code) })
  }
  return crumbs
}
