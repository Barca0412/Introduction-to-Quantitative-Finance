// One journal paper as its page and its drawer show it (研报库 → 学术论文 → 顶刊新论文).
// Used in the browser (OverseasLatest.vue, JournalPaperDrawer.vue) and at build time
// (scripts/site/journal_pages.mjs), so it must stay free of vitepress and node imports.
// The data is data/journals/site.json (scripts/journals/site_data.py): items carry p (the page's
// slug), d, s, t, tz / te, u, a, al, z, e, ai and, once tagged, f / m / dt / r, th / the, ds, nd, dz / de.
// A paper whose data was read from its full text also carries df ({ s, se, t, te, src, n }); the
// rest of it is in data/journals/detail.json, which only the paper's own page gets (fullData).
import { localizePath } from '../../../locales.mjs'

/** The page of one paper inside the site, without the base: '/en/library/paper/<slug>/'. */
export const journalSitePath = (slug, code = 'zh') => localizePath(`/library/paper/${slug}/`, code)

/** The slug in a journal paper page path inside a language, else ''. */
export const journalSlugOfPath = (inside) => String(inside || '').match(/^\/?library\/paper\/([^/[\]]+)\/?(?:index(?:\.md|\.html)?)?$/)?.[1] || ''

// Tag groups in the order shown: key on the paper -> the word in the list's address.
export const FACET_KEYS = [['f', 'field'], ['m', 'method'], ['dt', 'data'], ['r', 'region']]
// "Not stated" says nothing about a paper; it stays a filter, it is not shown as a tag.
const QUIET = { dt: ['unstated'], r: ['none'] }
export const shownTags = (item, key) => (item[key] || []).filter((id) => !(QUIET[key] || []).includes(id))

const zh = (code) => code === 'zh'
export const titleIn = (item, code) => (zh(code) ? item.tz || item.t : item.te || item.t)
export const summaryIn = (item, code) => (zh(code) ? item.z : item.e) || ''
// Some journals give names in capitals ("SEHOON KIM"): write them as names ("Sehoon Kim"),
// the same way as the research map's paper pages (scripts/site/paper_library.mjs).
const personName = (name) => (/\p{Ll}/u.test(name) || !/\p{Lu}/u.test(name) ? name : name.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, sep, c) => sep + c.toUpperCase()))
/** All authors: the full list when the line was cut to four, else the line itself. */
export const authorsOf = (item) => (item.al || String(item.a || '').replace(/ 等$/, '').split(', ').filter(Boolean)).map(personName)

/**
 * Up to `n` tagged papers on the same question: they share a field with `item`; more shared
 * fields, methods and data first, then the newest. Empty for a paper without tags.
 */
export function relatedPapers(item, items, n = 5) {
  if (!item.f?.length) return []
  const shared = (key, other) => (other[key] || []).filter((id) => (item[key] || []).includes(id)).length
  return items
    .filter((other) => other.p && other.p !== item.p && shared('f', other))
    .map((other) => ({ other, score: 3 * shared('f', other) + 2 * shared('m', other) + shared('dt', other) }))
    .sort((a, b) => b.score - a.score || (a.other.d < b.other.d ? 1 : a.other.d > b.other.d ? -1 : 0) || a.other.p.localeCompare(b.other.p))
    .slice(0, n).map(({ other }) => other)
}

// The order variables are shown in, by the part they play in the paper.
export const ROLE_ORDER = ['dependent', 'explanatory', 'mechanism', 'moderator', 'instrument', 'other']

/**
 * What a paper's page shows of the data read from its full text (one entry of detail.json), in the
 * page's language: { sample, period, filters, groups: [{ role, items }], controls, sources }.
 * A variable is { name, symbol, measure, page, coined }; `coined` marks a Chinese name the paper
 * does not use (it gave only a symbol or a definition). null without an entry.
 */
export function fullData(detail, code = 'zh') {
  if (!detail?.sample_zh) return null
  const pick = (o, key) => (zh(code) ? o[`${key}_zh`] : o[`${key}_en`]) || ''
  const entry = (v) => ({ name: pick(v, 'name') || v.name_zh, symbol: v.symbol || '', measure: pick(v, 'measure'), page: v.page || 0, coined: zh(code) && v.named === 'model' })
  return {
    sample: pick(detail, 'sample') || detail.sample_zh, period: pick(detail, 'period'),
    filters: (zh(code) ? detail.filters_zh : detail.filters_en) || [],
    groups: ROLE_ORDER.map((role) => ({ role, items: (detail.variables || []).filter((v) => v.role === role).map(entry) })).filter((g) => g.items.length),
    controls: (detail.controls || []).map(entry),
    sources: (detail.sources || []).map((s) => ({ name: s.name, provides: pick(s, 'provides'), page: s.page || 0 })),
  }
}

/**
 * Everything the page and the drawer show for one paper, in the page's language.
 * `data` is the whole site.json content ({ sources, items, tags }).
 */
export function journalView(item, data, code = 'zh') {
  const source = (data.sources || []).find((s) => s.id === item.s) || { id: item.s, name: item.s, name_en: item.s }
  const sourceName = (s) => (zh(code) ? s.name : s.name_en)
  const names = (key) => new Map((data.tags?.[key] || []).map((o) => [o.id, zh(code) ? o.zh : o.en]))
  const title = titleIn(item, code)
  // The data read from the full text replaces the one line written from the abstract.
  const brief = item.df ? { sample: (zh(code) ? item.df.s : item.df.se) || item.df.s, period: (zh(code) ? item.df.t : item.df.te) || '', sources: item.df.src || [], variables: item.df.n?.[0] || 0, controls: item.df.n?.[1] || 0 } : null
  const dataNote = brief ? '' : (zh(code) ? item.dz : item.de) || ''
  const doi = /^https:\/\/doi\.org\//.test(item.u || '') ? item.u.slice('https://doi.org/'.length) : ''
  const nameOf = new Map((data.sources || []).map((s) => [s.id, sourceName(s)]))
  return {
    slug: item.p, date: item.d, journalId: item.s, journal: sourceName(source), journalEn: source.name_en,
    title, original: title !== item.t ? item.t : '', rawTitle: item.t,
    authors: authorsOf(item), summary: summaryIn(item, code), ai: Boolean(item.ai),
    url: item.u || '', doi,
    tagged: Boolean(data.tags && item.f),
    // The data row also carries the description (which sample, period and source), when the abstract gave one.
    facets: data.tags && item.f ? FACET_KEYS.map(([key, param]) => ({ key, param, note: key === 'dt' ? dataNote : '', values: shownTags(item, key).map((id) => ({ id, name: names(key).get(id) || id })) })).filter((x) => x.values.length || x.note) : [],
    theory: (zh(code) ? item.th : item.the) || '', datasets: item.ds || [], newData: Boolean(item.nd),
    brief,
    related: relatedPapers(item, data.items || []).map((other) => ({ slug: other.p, title: titleIn(other, code), journal: nameOf.get(other.s) || other.s, date: other.d })),
  }
}
