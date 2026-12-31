// One journal paper as its page and its drawer show it (研报库 → 学术论文 → 顶刊新论文).
// Used in the browser (OverseasLatest.vue, JournalPaperDrawer.vue) and at build time
// (scripts/site/journal_pages.mjs), so it must stay free of vitepress and node imports.
// The data is data/journals/site.json (scripts/journals/site_data.py): items carry p (the page's
// slug), d, s, t, tz / te, u, a, al, ap (the authors' own pages, journalAuthor.mjs), z, e, ai and, once tagged, f / m / dt / r, th / the, ds, nd, dz / de.
// A paper whose data was read from its full text also carries df ({ s, se, t, te, src, n }); the
// rest of it is in data/journals/detail.json, which only the paper's own page gets (fullData), as
// is the abstract (abstractOf) and what the paper studies, its theory and its methods (studyOf).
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
// The English pages of a Chinese paper take item.ae, the same authors in English (scripts/journals/names_en.py);
// a name it could not spell stays as printed rather than leave an author out.
export const authorsOf = (item, code = 'zh') => {
  const printed = (item.al || String(item.a || '').replace(/ 等$/, '').split(', ').filter(Boolean)).map(personName)
  return zh(code) || !item.ae ? printed : printed.map((name, i) => item.ae[i] || name)
}
/** An institution line in the page's language: `orgs` (site.json) has the English of the Chinese ones; one it lacks is left out. */
export const orgIn = (line, orgs, code = 'zh') => (zh(code) || !/[㐀-鿿]/.test(line || '') ? line || '' : orgs?.[line] || '')
// item.ao: each author's institution in the authors' order ('' where the journal names none).
export const peopleOf = (item, code = 'zh', orgs = null) => authorsOf(item, code).map((name, i) => ({ name, org: orgIn(item.ao?.[i], orgs, code) }))
/** The line under a title in the lists: the first four authors, "等" / "et al." when there are more. */
export const authorLine = (item, code = 'zh') => {
  const cut = / 等$/.test(item.a || '')
  return { names: zh(code) || !item.ae ? String(item.a || '').replace(/ 等$/, '').split(', ').filter(Boolean) : authorsOf(item, code).slice(0, 4), more: cut ? (zh(code) ? ' 等' : ' et al.') : '' }
}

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

/**
 * The abstract a paper's page shows (one entry of detail.json: ab as published, abz its Chinese
 * translation, abe the English abstract a Chinese journal publishes itself), as parts in reading
 * order: [{ kind, lang, text }]. kind is 'original', 'translation' (ours, by a model) or 'journal'
 * (the journal's own English abstract). The Chinese page of an overseas paper has the translation
 * and then the original; the English page of a Chinese paper has the journal's English abstract,
 * else the Chinese one. null without an abstract.
 */
export function abstractOf(detail, code = 'zh') {
  if (!detail?.ab) return null
  const chinese = /[\u4e00-\u9fff]/.test(detail.ab.slice(0, 200))
  const original = { kind: 'original', lang: chinese ? 'zh' : 'en', text: detail.ab }
  if (zh(code)) return chinese || !detail.abz ? [original] : [{ kind: 'translation', lang: 'zh', text: detail.abz }, original]
  return chinese && detail.abe ? [{ kind: 'journal', lang: 'en', text: detail.abe }] : [original]
}

// The files stand on the main site's own disk: the GitHub Pages copy of the site links there too.
export const JOURNAL_FILES = 'https://quant.hfthnu.com/files/journals/'

/** 260448 -> '254 KB', 98863104 -> '94 MB' */
export function fileSize(bytes) {
  if (!bytes) return ''
  const mb = bytes / 1024 ** 2
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`
  return mb >= 10 ? `${Math.round(mb)} MB` : mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/**
 * The files a journal published with a paper (`files` of one entry of detail.json), as its page
 * lists them: { heading, items: [{ kind, ext, size, entries, has, url, name, broken }] }. heading is
 * 'code' when there is data or code among them, 'appendix' when there are only appendices, else
 * 'files'. A file that is damaged at the journal has no url. null without files.
 */
export function recognitionOf(detail, code = 'zh') {
  const rc = detail?.rc
  if (!rc) return null
  const lang = zh(code) ? 'zh' : 'en'
  const out = {
    grants: (rc.f || []).map((g) => ({ name: g[lang] || g.zh, code: g.c || '' })),
    meetings: (rc.c || []).map((m) => (m[lang] || m.zh) + (m.y ? ` ${m.y}` : '')),
    places: rc.s || [],
    awards: (rc.w || []).map((a) => a.n + (a.y ? ` ${a.y}` : '')),
  }
  return out.grants.length || out.meetings.length || out.places.length || out.awards.length ? out : null
}

/**
 * Who funded a paper and where it was presented (`rc` of one entry of detail.json, read from what the
 * paper prints: scripts/journals/recognition.py), in the page's language: grants (name, number), named
 * conferences with the year, the universities and institutions of its seminars, prizes. See recognitionOf above.
 */
export function filesOf(detail) {
  const files = detail?.files || []
  if (!files.length) return null
  const items = files.map((f) => ({
    kind: f.kind, ext: f.ext.toUpperCase(), size: fileSize(f.size), entries: f.entries || 0, has: f.has || [], broken: Boolean(f.broken),
    url: f.broken ? '' : JOURNAL_FILES + f.path.split('/').map(encodeURIComponent).join('/'), name: f.path.replace(/\//g, '-'),
  }))
  const good = items.filter((f) => !f.broken)
  const heading = good.some((f) => f.has.length || f.kind === 'replication') ? 'code' : good.length && good.every((f) => f.kind === 'appendix') ? 'appendix' : 'files'
  return { heading, items }
}

/** The day a paper came out, or only its month ('2025-03') when the record gives no day. */
export const dateOf = (item) => (item.dm ? item.d.slice(0, 7) : item.d)

// The order variables are shown in, by the part they play in the paper.
export const ROLE_ORDER = ['dependent', 'explanatory', 'mechanism', 'moderator', 'instrument', 'other']

/**
 * What a paper's page shows of the data read from its full text (one entry of detail.json), in the
 * page's language: { sample, period, filters, groups: [{ role, items }], controls, sources }.
 * A variable is { name, symbol, measure, page, coined }; `coined` marks a Chinese name the paper
 * does not use (it gave only a symbol or a definition). An overseas paper's Chinese names are
 * translations: `original` is the name as the paper writes it. null without an entry.
 */
export function fullData(detail, code = 'zh', tex = null) {
  if (!detail?.sample_zh) return null
  const line = (text) => lineOf(text, tex)
  const pick = (o, key) => (zh(code) ? o[`${key}_zh`] : o[`${key}_en`]) || ''
  const overseas = Boolean(detail.study?.version)
  const entry = (v) => ({ name: pick(v, 'name') || v.name_zh, symbol: symbolOf(v.symbol, tex), measure: line(pick(v, 'measure')), page: v.page || 0, coined: zh(code) && !overseas && v.named === 'model', ...(zh(code) && overseas && v.name_en !== v.name_zh && v.name_en !== v.symbol ? { original: v.name_en } : {}) })
  return {
    sample: line(pick(detail, 'sample') || detail.sample_zh), period: pick(detail, 'period'),
    filters: ((zh(code) ? detail.filters_zh : detail.filters_en) || []).map(line),
    groups: ROLE_ORDER.map((role) => ({ role, items: (detail.variables || []).filter((v) => v.role === role).map(entry) })).filter((g) => g.items.length),
    controls: (detail.controls || []).map(entry),
    sources: (detail.sources || []).map((s) => ({ name: s.name, provides: pick(s, 'provides'), page: s.page || 0 })),
  }
}

// The parts of a paper's analysis in the order shown (scripts/journals/study.py, STEPS).
export const STEP_ORDER = ['estimation', 'baseline', 'identification', 'robustness', 'mechanism', 'heterogeneity', 'further', 'other']

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const MATH = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g
const typesetter = (tex) => (source, display) => {
  try { if (tex) return tex(source.trim(), display) } catch { /* shown as written */ }
  return `<code class="pp-tex">${escapeHtml(source.trim())}</code>`
}

// In a sentence of plain text a dollar sign is as often a sum of money ("between $50 and $200") as the start
// of a symbol ("$g^*$"): a symbol has no blank just inside its dollar signs and does not begin like an amount.
const SYMBOL = /\$(?!\s)([^$\n]*[^$\s])\$/y
const AMOUNT = /^\d[\d,.]*(?:[\s)\]%;:–—-]|[a-z]|$)/i

/**
 * A sentence shown on one line (a question, a hypothesis, a sample, how a variable is measured): the text
 * itself, or { html } with its symbols typeset when it has any. `tex` as for richBlocks.
 */
export function lineOf(text, tex = null) {
  const source = String(text || '')
  if (!source.includes('$')) return source
  let html = ''
  let found = false
  for (let at = 0; at < source.length;) {
    const next = source.indexOf('$', at)
    if (next < 0) { html += escapeHtml(source.slice(at)); break }
    html += escapeHtml(source.slice(at, next))
    SYMBOL.lastIndex = next
    const m = SYMBOL.exec(source)
    const money = m && AMOUNT.test(m[1]) && !m[1].includes('\\') && !/^\d[\d,.]*$/.test(m[1])
    if (m && !money) { found = true; html += typesetter(tex)(m[1], false); at = next + m[0].length } else { html += '$'; at = next + 1 }
  }
  return found ? { html } : source
}
// A variable's symbol: typeset when it is written in LaTeX ("\hat{P}_{k,t}", "Tax_ratio_{it}"), as it is otherwise or when it cannot be.
const symbolOf = (symbol, tex) => {
  if (!/\\[a-zA-Z]|[_^]\{/.test(symbol || '')) return lineOf(symbol, tex)
  const source = symbol.replace(/^\$+|\$+$/g, '').replace(/(?<!\\)[&$]/g, '\\$&')
  const named = /\\(?:text|math|operatorname)/.test(source) ? source
    : source.replace(/(?<![\\a-zA-Z])[a-zA-Z]{2,}(?:_[a-zA-Z]{2,})*/g, (word) => `\\mathit{${word.replace(/_/g, '\\_')}}`)
  try { return { html: tex(named, false) } } catch { return symbol }
}

/**
 * A text with paragraphs and LaTeX (the theory, the model and the methods of a paper read in full)
 * as blocks for the page: { html } for a paragraph, with its symbols typeset, and { math } for an
 * equation on a line of its own. Paragraphs are set apart by a blank line; an equation stands
 * between $$ and $$, a symbol in a sentence between $ and $.
 * `tex(source, display)` gives the HTML of one piece of LaTeX (KaTeX, at build time); without it,
 * or when it throws, the source is shown as it was written.
 */
export function richBlocks(text, tex = null) {
  const typeset = typesetter(tex)
  const words = (s) => escapeHtml(s).replace(/\n/g, '<br>')
  const blocks = []
  for (const paragraph of String(text || '').split(/\n{2,}/)) {
    let at = 0
    let html = ''
    const close = () => { if (html.trim()) blocks.push({ html: html.trim() }); html = '' }
    for (const m of paragraph.matchAll(MATH)) {
      html += words(paragraph.slice(at, m.index))
      at = m.index + m[0].length
      if (m[1] !== undefined) { close(); blocks.push({ math: typeset(m[1], true) }) } else html += typeset(m[2], false)
    }
    html += words(paragraph.slice(at))
    close()
  }
  return blocks
}

// A hypothesis's label as the paper prints it (假说 2a（信号渠道）) in English (Hypothesis 2a (Signaling Channel)).
const LABEL_KINDS = [['假设', 'Hypothesis'], ['假说', 'Hypothesis'], ['命题', 'Proposition'], ['推论', 'Corollary']]
const LABEL_FIRST = { 核心: 'Core', 核心研究: 'Core', 实证: 'Empirical', 基准: 'Baseline', 机制: 'Mechanism' }
const LABEL_NOTES = {
  基准效应: 'Baseline Effect', 作用机制: 'Mechanism', 经济后果: 'Economic Consequences', 主假说: 'Main Hypothesis',
  资产减值损失渠道: 'Asset Impairment Loss Channel', 漂绿行为渠道: 'Greenwashing Channel', 代理冲突渠道: 'Agency Conflict Channel',
  信号渠道: 'Signaling Channel', 公司治理渠道: 'Corporate Governance Channel',
  促进信息获取: 'Easier Access to Information', 降低处理难度: 'Easier Information Processing', 降低抵押要求: 'Less Reliance on Collateral',
}
const HAN = /\p{Script=Han}/u
/**
 * The label of a hypothesis on the English page. The kind of statement and its number always come out in
 * English; a remark in Chinese that LABEL_NOTES does not know is left out, so no Chinese is ever shown.
 */
export function labelInEnglish(label) {
  const text = String(label || '').trim()
  if (!HAN.test(text)) return text
  const note = text.match(/[（(]([^（）()]*\p{Script=Han}[^（）()]*)[）)]\s*$/u)
  const head = (note ? text.slice(0, note.index) : text).trim()
  const kind = LABEL_KINDS.find(([word]) => head.includes(word))
  const [before, after] = kind ? [head.slice(0, head.indexOf(kind[0])), head.slice(head.indexOf(kind[0]) + kind[0].length)] : ['', head]
  const number = after.replace(/[一二三四五六七八九]/g, (n) => '一二三四五六七八九'.indexOf(n) + 1).replace(/\p{Script=Han}+/gu, ' ').replace(/（/g, '(').replace(/）/g, ')').trim()
  const words = [LABEL_FIRST[before.trim()], kind ? kind[1] : /^\d/.test(number) || !number ? 'Hypothesis' : '', number, note && LABEL_NOTES[note[1].trim()] ? `(${LABEL_NOTES[note[1].trim()]})` : '']
  return words.filter(Boolean).join(' ')
}

/**
 * What a paper's page shows of what was read from its full text about the study itself (the
 * `study` of one entry of detail.json), in the page's language:
 * { question, object, theories: [{ name, use, page, coined }], model, hypotheses: [{ label, text, page }],
 *   contributions: [text], steps: [{ step, items: [{ name, how }] }], version, differs }; a text is what lineOf() gives.
 * A hypothesis is the paper's own sentence on the page in the paper's language, its translation on
 * the other. Its label follows the page's language too (labelInEnglish). `version` ({ kind, dated, uncompared }) is there for overseas papers only: which version was read,
 * and `differs` is where the published abstract says something else than that version.
 * null without an entry.
 */
export function studyOf(detail, code = 'zh', tex = null) {
  const study = detail?.study
  if (!study?.methods?.length) return null
  const line = (text) => lineOf(text, tex)
  const pick = (o, key) => (zh(code) ? o[`${key}_zh`] : o[`${key}_en`]) || ''
  // English names come as the model wrote them, some in lower case: a name on a line of its own starts with a capital.
  const named = (o) => { const name = pick(o, 'name') || o.name_zh || ''; return zh(code) ? name : name.charAt(0).toUpperCase() + name.slice(1) }
  const methods = study.methods.map((m) => ({ step: STEP_ORDER.includes(m.step) ? m.step : 'other', name: line(named(m)), how: richBlocks(pick(m, 'how'), tex) }))
  return {
    question: line(pick(study, 'question')), object: line(pick(study, 'object')), model: richBlocks(pick(study, 'model'), tex),
    theories: (study.theories || []).map((t) => ({ name: line(named(t)), use: richBlocks(pick(t, 'use'), tex), page: t.page || 0, coined: zh(code) && !study.version && t.named === 'model' })),
    hypotheses: (study.hypotheses || []).map((h) => ({ label: zh(code) ? h.label : labelInEnglish(h.label), text: line(zh(code) ? h.zh : h.en || h.zh), page: h.page || 0 })),
    contributions: ((zh(code) ? study.contributions_zh : study.contributions_en) || []).map(line),
    steps: STEP_ORDER.map((step) => ({ step, items: methods.filter((m) => m.step === step) })).filter((g) => g.items.length),
    version: study.version ? { kind: study.version.kind, dated: study.version.dated || '', uncompared: Boolean(study.version.uncompared) } : null, differs: line(pick(study, 'differs')),
  }
}

/**
 * Everything the page and the drawer show for one paper, in the page's language.
 * `data` is the whole site.json content ({ sources, items, tags }).
 */
/** 《管理世界》2026 年第 12 期，第 57–72 页 / Journal of Management World, 2026, No. 12, pp. 57–72 */
export function citeLine(journal, [year, issue, pages], code = 'zh') {
  const range = String(pages || '').replace(/-/g, '–')
  if (zh(code)) return `《${journal}》${year} 年第 ${issue} 期${range ? `，第 ${range} 页` : ''}`
  return `${journal}, ${year}, No. ${issue}${range ? `, ${/[–,]/.test(range) ? 'pp.' : 'p.'} ${range}` : ''}`
}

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
    slug: item.p, date: dateOf(item), journalId: item.s, journal: sourceName(source), journalEn: source.name_en,
    title, original: title !== item.t ? item.t : '', rawTitle: item.t,
    authors: authorsOf(item, code), people: item.ao?.some(Boolean) ? peopleOf(item, code, data.orgs) : [], summary: summaryIn(item, code), ai: Boolean(item.ai),
    // The pages of the authors who have one, in the authors' order ('' for the others); absent when none has (journalAuthor.mjs).
    ...(item.ap?.some(Boolean) ? { authorPages: item.ap } : {}),
    url: item.u || '', doi,
    // Where the paper was printed, for a journal whose site keeps only the current issue: when the
    // article page is gone there is no link (url is ''), and this line says where to find the paper.
    cite: item.ci ? citeLine(sourceName(source), item.ci, code) : '', gone: Boolean(item.ci && !item.u),
    // Where the link leads when it is not the paper's own page: 'issue' (the issue's list) or 'home' (the journal's site).
    place: item.u ? item.lk || '' : '', hasFiles: item.fl || 0,
    tagged: Boolean(data.tags && item.f),
    // The data row also carries the description (which sample, period and source), when the abstract gave one.
    facets: data.tags && item.f ? FACET_KEYS.map(([key, param]) => ({ key, param, note: key === 'dt' ? dataNote : '', values: shownTags(item, key).map((id) => ({ id, name: names(key).get(id) || id })) })).filter((x) => x.values.length || x.note) : [],
    theory: (zh(code) ? item.th : item.the) || '', datasets: item.ds || [], newData: Boolean(item.nd),
    brief,
    related: relatedPapers(item, data.items || []).map((other) => ({ slug: other.p, title: titleIn(other, code), journal: nameOf.get(other.s) || other.s, date: dateOf(other) })),
  }
}
