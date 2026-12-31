// Pages that gather what the site knows about one subject, each at a fixed
// address in three forms (page, Markdown, JSON):
//   /arxiv/topic/<id>/        a research direction: the 12 finance domains and 9 methods
//   /arxiv/question/<id>/     a research question (data/topics/questions.json)
// Built from the same public records and the same code as the MCP tools
// (agent/core.mjs), so a page and the topic_overview tool cannot disagree.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { paperSlug } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'
import { translate } from '../../docs/.vitepress/theme/i18n/core.mjs'
import { topicList, topicDigest, discover, vectorTable, teach, mentions } from '../../agent/core.mjs'
import { publicDatasets, publicExtras } from './agent_data.mjs'
import { SITE } from './public_data.mjs'

const QUESTIONS_FILE = fileURLToPath(new URL('../../data/topics/questions.json', import.meta.url))
const QUESTION_PAPERS = 12

let state
/** The public records and reference files, read once per build. null without radar data. */
function source() {
  if (state !== undefined) return state
  // Only what topic pages show, kept for the whole build: the radar, broker reports and conference talks (12-30, #199).
  const datasets = publicDatasets(process.env.SITE_BUILT_AT || new Date().toISOString(), undefined, { only: ['papers', 'reports', 'meetings'] })
  const extras = datasets.papers ? publicExtras() : {}
  if (extras.taxonomy) teach(extras.taxonomy)
  state = datasets.papers && extras.taxonomy ? { datasets, extras } : null
  if (!state) console.warn('[topic pages] no radar data; building without topic pages')
  return state
}

export function loadQuestions(file = QUESTIONS_FILE) {
  if (!existsSync(file)) return []
  const { questions } = JSON.parse(readFileSync(file, 'utf8'))
  for (const q of questions) {
    if (!/^[a-z0-9-]+$/.test(q.id) || !q.zh || !q.en || !Array.isArray(q.keywords) || !q.keywords.length) throw new Error('data/topics/questions.json: bad question ' + JSON.stringify(q.id))
  }
  return questions
}

const prefix = code => (code === 'zh' ? '' : '/' + code)
const inLang = (code, zh, en) => (code === 'zh' ? zh || en : en || zh) || ''
// The site's notes say so when an abstract is silent on a point ("摘要未说明…"). Those clauses
// are not worth a line here: they are dropped, and what a clause adds after "，但" is kept.
const SILENT = /^(摘要|文中|论文)?中?(未|没有)(明确|具体)?(说明|提及|提到|给出|讨论|涉及)|^not stated|^the (abstract|paper) does not (state|mention|specify|discuss)/i
export function stated(note, code) {
  const zh = code === 'zh'
  const clauses = String(note || '').trim().replace(/[。.]$/, '').split(zh ? /；/ : /;\s+/)
    .map(clause => clause.trim())
    .map(clause => (SILENT.test(clause) ? clause.match(zh ? /，但(.+)$/s : /,\s+but\s+(.+)$/is)?.[1]?.trim() || '' : clause))
    .filter(clause => clause.length >= 6 && !SILENT.test(clause))
  if (!clauses.length) return ''
  const text = clauses.join(zh ? '；' : '; ')
  return text[0].toUpperCase() + text.slice(1) + (zh ? '。' : '.')
}
const noteIn = (code, paper, key) => stated(code === 'zh' ? paper.points?.zh?.[key] : paper.points?.en?.[key], code)


function names(tx) {
  const table = new Map()
  for (const group of [tx.tasks, tx.domains, tx.methods, tx.markets, tx.paper_types]) for (const t of group) table.set(t.id, t)
  return (code, id) => inLang(code, table.get(id)?.zh, table.get(id)?.en) || id
}

/** A paper as a page shows it, in one language. */
function paperItem(code, paper, name) {
  return {
    id: paper.id, slug: paperSlug(paper.id), title: paper.title, date: paper.date, summary: inLang(code, paper.summary?.zh, paper.summary?.en),
    status: paper.status, venue: paper.venue?.name || '', code: paper.code_urls || [],
    markets: (paper.markets || []).map(id => name(code, id)), methods: (paper.methods || []).map(id => name(code, id)),
  }
}

const counted = (code, rows, name) => rows.filter(r => r.value && r.value !== 'none').slice(0, 8).map(r => ({ name: name(code, r.value), n: r.count }))
const reportItem = r => ({ title: r.title, broker: r.broker || '', date: r.date || '', url: r.url })
const talkItem = r => ({ title: r.title, conference: r.name || r.conference, date: r.meeting_date, url: r.url })

/** One direction page in one language. */
function directionView(code, id) {
  const { datasets, extras } = source()
  const name = names(extras.taxonomy)
  const byId = new Map(datasets.papers.records.map(p => [p.id, p]))
  const d = topicDigest(datasets.papers, { digest: extras.topics, tx: extras.taxonomy, reports: datasets.reports, meetings: datasets.meetings,
    today: (process.env.SITE_BUILT_AT || new Date().toISOString()).slice(0, 10) }, id)
  const rows = datasets.papers.records.filter(p => p.domains.includes(id) || p.methods.includes(id))
  const paper = line => paperItem(code, byId.get(line.id), name)
  return {
    id, kind: 'direction', group: d.topic.kind, name: inLang(code, d.topic.zh, d.topic.en), otherName: inLang(code === 'zh' ? 'en' : 'zh', d.topic.zh, d.topic.en),
    papers: d.papers, from: rows.at(-1)?.date || '', to: rows[0]?.date || '', withCode: d.with_code_total,
    accepted: rows.filter(p => p.status === 'accepted' || p.status === 'published').length,
    weeks: (d.weekly_counts || []).slice(-12).map(w => ({ week: w.week_of, n: w.papers })),
    keywords: (d.frequent_keywords || []).filter(k => k.id !== id).slice(0, 12).map(k => ({ name: inLang(code, k.name, k.name_en), n: k.n })),
    institutions: (d.institutions || []).slice(0, 8).map(i => ({ name: inLang(code, i.name, i.name_en), n: i.n })),
    authors: (d.authors || []).slice(0, 8).map(a => ({ name: a.name, n: a.n })),
    markets: counted(code, d.by_market, name), tasks: counted(code, d.by_task, name),
    representative: d.representative.map(paper), latest: d.latest.map(paper), codePapers: d.with_code.map(paper),
    reports: (d.broker_reports_mentioning_it || []).map(reportItem), talks: (d.upcoming_conference_talks || []).map(talkItem),
  }
}

/** One question page in one language: the papers a search for it finds, set side by side. */
function questionView(code, spec) {
  const { datasets, extras } = source()
  const name = names(extras.taxonomy)
  const table = extras.vectors ? vectorTable(extras.vectors) : null
  const found = discover(datasets.papers, table, { question: spec.en, keywords: spec.keywords, ...spec.filters })
    .results.filter(r => r.found_by === 'keywords').slice(0, QUESTION_PAPERS).map(r => r.paper)
  const experiments = extras.experiments?.papers || {}
  const items = found.map(p => ({
    ...paperItem(code, p, name),
    problem: noteIn(code, p, 'problem'), method: noteIn(code, p, 'method'), result: noteIn(code, p, 'result'), limitation: noteIn(code, p, 'limitation'),
    experiment: experiments[p.id] ? { fields: experiments[p.id].fields, review: experiments[p.id].review, source: experiments[p.id].source } : null,
  }))
  const terms = [...spec.keywords, spec.zh]
  return {
    id: spec.id, kind: 'question', name: inLang(code, spec.zh, spec.en), otherName: inLang(code === 'zh' ? 'en' : 'zh', spec.zh, spec.en),
    keywords: spec.keywords, filters: Object.entries(spec.filters || {}).flatMap(([, ids]) => ids.map(id => name(code, id))),
    reviewed: spec.reviewed || '', conclusions: (spec.conclusions || []).map(c => inLang(code, c.zh, c.en)).filter(Boolean),
    papers: items.length, withCode: items.filter(p => p.code.length).length, experimentsRead: items.filter(p => p.experiment).length,
    from: items.map(p => p.date).sort()[0] || '', to: items.map(p => p.date).sort().at(-1) || '',
    representative: items,
    timeline: [...items].sort((a, b) => a.date.localeCompare(b.date)).map(({ id, slug, title, date, method }) => ({ id, slug, title, date, method })),
    reports: datasets.reports ? mentions('reports', datasets.reports, terms, { limit: 6 }).map(reportItem) : [],
  }
}

const listCache = new Map()
/** Every page of both kinds in one language: [{ kind, id, view }]. */
export function topicViews(code) {
  if (listCache.has(code)) return listCache.get(code)
  const s = source()
  const list = !s ? [] : [
    ...topicList(s.datasets.papers, s.extras.topics, s.extras.taxonomy).filter(t => t.papers).map(t => ({ kind: 'direction', id: t.id, view: directionView(code, t.id) })),
    ...loadQuestions().map(spec => ({ kind: 'question', id: spec.id, view: questionView(code, spec) })).filter(q => q.view.papers),
  ]
  listCache.set(code, list)
  return list
}

/** Routes for docs/<lang>/arxiv/topic/[id]/ and docs/<lang>/arxiv/question/[id]/. */
export const topicRoutes = (code, kind) => topicViews(code).filter(t => t.kind === kind).map(({ id, view }) => ({ params: { id, topic: view } }))

/** The lists on /arxiv/topic/: every direction and question with its size. */
export const topicSummaries = code => topicViews(code).map(({ kind, id, view }) => ({ kind, id, group: view.group || '', name: view.name, papers: view.papers, withCode: view.withCode }))

export const topicPath = (code, kind, id) => `${prefix(code)}/arxiv/${kind === 'question' ? 'question' : 'topic'}/${id}/`
export const topicTitle = (code, view) => translate(code, view.kind === 'question' ? 'topicPage.questionTitle' : 'topicPage.title', { name: view.name })

/**
 * Title and description for search results (config.ts); the heading on the page stays
 * topicTitle. They have to fit: 60 characters for the title, so the site's name is added only
 * where there is room (`suffix`) and a long question has a shorter form (seo_en in
 * questions.json), and 155 for an English description.
 */
export function topicSeo(code, view) {
  const question = view.kind === 'question'
  const name = question ? loadQuestions().find(q => q.id === view.id)?.['seo_' + code] || view.name
    : view.id === 'other' ? translate(code, 'topicPage.otherMethods') : view.name
  const title = topicTitle(code, { ...view, name })
  return {
    title, suffix: `${title} | FinPaperRadar`.length <= 60,
    description: translate(code, question ? 'topicPage.questionDescription' : 'topicPage.description', { name, n: view.papers, code: view.withCode, to: view.to }),
  }
}

/** What each page shows, for its "last changed" date (scripts/site/page_dates.mjs). */
export function topicPageContents(codes) {
  const out = new Map()
  for (const code of codes) {
    const list = topicViews(code)
    for (const { kind, id, view } of list) out.set(topicPath(code, kind, id), view)
    if (list.length) out.set(`${prefix(code)}/arxiv/topic/`, topicSummaries(code))
  }
  return out
}

// ---- the same page as Markdown --------------------------------------------------

const t = (code, key, params) => translate(code, 'topicPage.' + key, params)
const paperUrl = (code, origin, p) => `${origin}${prefix(code)}/arxiv/paper/${p.slug}/`
const mdPaper = (code, origin, p) => `- [${p.title}](${paperUrl(code, origin, p)}) (${p.date}${p.venue ? ', ' + p.venue : ''})${p.summary ? '\n  ' + p.summary : ''}${p.code.length ? '\n  ' + t(code, 'code') + ': ' + p.code.join(' , ') : ''}`
const mdList = (title, rows) => (rows.length ? ['## ' + title, '', ...rows, ''] : [])

export function topicMarkdown(code, view, origin = SITE) {
  const address = origin + topicPath(code, view.kind, view.id)
  const head = ['# ' + topicTitle(code, view), '', t(code, view.kind === 'question' ? 'questionLead' : 'lead', view), '',
    '> ' + t(code, view.kind === 'question' && !view.reviewed ? 'autoNote' : 'note'), '', t(code, 'pageAddress') + ': ' + address, '']
  if (view.kind === 'question') {
    return [...head,
      t(code, 'searchedWith') + ': ' + [...view.keywords, ...view.filters].join(', '), '',
      ...mdList(t(code, 'conclusions'), view.conclusions.map(c => '- ' + c)),
      ...mdList(t(code, 'representative'), view.representative.map(p => mdPaper(code, origin, p))),
      ...mdList(t(code, 'timeline'), view.timeline.map(p => `- ${p.date} [${p.title}](${paperUrl(code, origin, p)})${p.method ? ': ' + p.method : ''}`)),
      ...mdList(t(code, 'results'), view.representative.filter(p => p.result).map(p => `- **${p.title}**: ${p.result}`)),
      '## ' + t(code, 'conditions'), '', view.experimentsRead ? t(code, 'conditionsSome', { n: view.experimentsRead, total: view.papers }) : t(code, 'conditionsNone'), '',
      ...view.representative.filter(p => p.experiment).flatMap(p => ['### ' + p.title, '', ...Object.entries(p.experiment.fields).map(([k, f]) =>
        `- ${k}: ${f ? [].concat(f.value).join('; ') + ' (' + Object.entries(f.where).map(([w, v]) => w + ' ' + v).join(', ') + ')' : t(code, 'notStated')}`), '']),
      ...mdList(t(code, 'limitations'), view.representative.filter(p => p.limitation).map(p => `- **${p.title}**: ${p.limitation}`)),
      ...mdList(t(code, 'codePapers'), view.representative.filter(p => p.code.length).map(p => `- [${p.title}](${paperUrl(code, origin, p)}): ${p.code.join(' , ')}`)),
      ...mdList(t(code, 'reports'), view.reports.map(r => `- [${r.title}](${r.url})${r.broker ? ' · ' + r.broker : ''}${r.date ? ' · ' + r.date : ''}`)),
      t(code, 'forAgents', { tool: 'discover_papers / compare_papers' }), ''].join('\n')
  }
  const counts = rows => rows.map(r => `${r.name} ${r.n}`).join(' · ')
  return [...head,
    ...(view.weeks.length ? ['## ' + t(code, 'weeks'), '', view.weeks.map(w => `${w.week}: ${w.n}`).join(' · '), ''] : []),
    ...(view.keywords.length ? ['## ' + t(code, 'keywords'), '', counts(view.keywords), ''] : []),
    ...(view.markets.length ? ['## ' + t(code, 'markets'), '', counts(view.markets), ''] : []),
    ...(view.tasks.length ? ['## ' + t(code, 'tasks'), '', counts(view.tasks), ''] : []),
    ...(view.institutions.length ? ['## ' + t(code, 'institutions'), '', counts(view.institutions), ''] : []),
    ...(view.authors.length ? ['## ' + t(code, 'authors'), '', counts(view.authors), ''] : []),
    ...mdList(t(code, 'representative'), view.representative.map(p => mdPaper(code, origin, p))),
    ...mdList(t(code, 'latest'), view.latest.map(p => mdPaper(code, origin, p))),
    ...mdList(t(code, 'codePapers'), view.codePapers.map(p => mdPaper(code, origin, p))),
    ...mdList(t(code, 'reports'), view.reports.map(r => `- [${r.title}](${r.url})${r.broker ? ' · ' + r.broker : ''}${r.date ? ' · ' + r.date : ''}`)),
    ...mdList(t(code, 'talks'), view.talks.map(r => `- ${r.date} ${r.conference}: [${r.title}](${r.url})`)),
    t(code, 'forAgents', { tool: 'topic_overview' }), ''].join('\n')
}

/** Writes index.md (each language) and data.json next to every page. */
export function writeTopicFiles(outDir, codes, origin = SITE) {
  let written = 0
  for (const code of codes) {
    for (const { kind, id, view } of topicViews(code)) {
      const dir = join(outDir, topicPath(code, kind, id))
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'index.md'), topicMarkdown(code, view, origin))
      writeFileSync(join(dir, 'data.json'), JSON.stringify({ page: origin + topicPath(code, kind, id), language: code, ...view }))
      written += 1
    }
  }
  return written
}
