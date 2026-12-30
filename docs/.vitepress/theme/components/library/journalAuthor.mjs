// One author of the Chinese journals' papers as the author's page shows it (研究 → 顶刊新论文 → 作者).
// Used in the browser (OverseasLatest.vue, JournalPaperDrawer.vue, JournalPaperPage.vue: an author's
// name links to the page) and at build time (scripts/site/author_pages.mjs), so it must stay free
// of vitepress and node imports.
// The data is data/journals/authors.json (scripts/journals/authors.py): people carry id, name, en
// (the name in Latin letters), orgs ([{ n, o, oe, e, a, b }]: the university, the institution line of
// the latest paper there and that line in English, the university's English name, the first and the last
// paper's date), papers and abroad ([[slug, the author's place among the paper's authors]], newest first)
// and co ([[name, papers together, id of that co-author's page or '', the name in English]]).
import { localizePath } from '../../../locales.mjs'
import { authorsOf, FACET_KEYS, shownTags, titleIn, dateOf } from './journalPaper.mjs'

/** The page of one author inside the site, without the base: '/en/library/author/<id>/'. */
export const authorSitePath = (id, code = 'zh') => localizePath(`/library/author/${id}/`, code)

/** The id in an author page path inside a language, else ''. */
export const authorIdOfPath = (inside) => String(inside || '').match(/^\/?library\/author\/([^/[\]]+)\/?(?:index(?:\.md|\.html)?)?$/)?.[1] || ''

/**
 * The papers with `ap` on those that have an author with a page: the ids of the authors' pages in
 * the authors' order, '' for an author without one. Papers without such an author are returned as
 * they are, so without authors.json (people = []) nothing changes and every name stays plain text.
 */
export function attachAuthorPages(items, people) {
  const pages = new Map()
  for (const person of people || []) {
    for (const [slug, place] of [...(person.papers || []), ...(person.abroad || [])]) {
      if (!pages.has(slug)) pages.set(slug, new Map())
      pages.get(slug).set(place, person.id)
    }
  }
  if (!pages.size) return items
  return items.map((item) => {
    const mine = pages.get(item.p)
    if (!mine) return item
    return { ...item, ap: authorsOf(item).map((_, place) => mine.get(place) || '') }
  })
}

const zh = (code) => code === 'zh'
const year = (day) => String(day || '').slice(0, 4)

/**
 * Everything an author's page shows, in the page's language. `data` is the whole site.json content
 * ({ sources, items, tags }).
 * Papers no longer on the site (an overseas paper older than a year) are left out.
 */
export function authorView(person, data, code = 'zh') {
  const bySlug = new Map((data.items || []).filter((it) => it.p).map((it) => [it.p, it]))
  const journal = new Map((data.sources || []).map((s) => [s.id, zh(code) ? s.name : s.name_en]))
  const row = ([slug, place]) => {
    const item = bySlug.get(slug)
    if (!item) return null
    const title = titleIn(item, code)
    return { slug, title, original: title !== item.t ? item.t : '', journalId: item.s, journal: journal.get(item.s) || item.s, date: dateOf(item),
      with: authorsOf(item, code).filter((_, i) => i !== place), item }
  }
  const home = (person.papers || []).map(row).filter(Boolean)
  const abroad = (person.abroad || []).map(row).filter(Boolean)
  const all = [...home, ...abroad]
  const count = (ids, names) => {
    const n = new Map()
    for (const id of ids) n.set(id, (n.get(id) || 0) + 1)
    return [...n.entries()].map(([id, k]) => ({ id, name: names.get(id) || id, n: k })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
  }
  const tagNames = (key) => new Map((data.tags?.[key] || []).map((o) => [o.id, zh(code) ? o.zh : o.en]))
  const facets = FACET_KEYS.filter(([key]) => key === 'f' || key === 'm')
    .map(([key, param]) => ({ key, param, values: count(all.flatMap((p) => shownTags(p.item, key)), tagNames(key)) }))
    .filter((x) => x.values.length)
  const latin = person.en || ''
  const clean = ({ item, ...paper }) => paper
  return {
    id: person.id, name: zh(code) ? person.name : latin || person.name, other: zh(code) ? latin : latin ? person.name : '',
    nameZh: person.name, nameEn: latin,
    orgs: (person.orgs || []).map((o) => ({ name: zh(code) ? o.o || o.n : o.oe || o.e || o.o || o.n, university: o.n, universityEn: o.e || '', from: year(o.a), to: year(o.b) })),
    papers: home.map(clean), abroad: abroad.map(clean),
    journals: count(all.map((p) => p.journalId), journal),
    // The journals of the papers that make the page (the Chinese ones), for the sentence under the name.
    homeJournals: count(home.map((p) => p.journalId), journal).map((j) => j.name),
    facets,
    // Co-authors are named in the page's language, as in the lines under the papers.
    partners: (person.co || []).map(([name, n, page, en]) => ({ name: zh(code) ? name : en || name, n, page: page || '' })),
    from: year(all.map((p) => p.date).sort()[0]), to: year(all.map((p) => p.date).sort().at(-1)),
  }
}
