// The condensed weekly digest (/weekly/ and /weekly/<week>/): one news issue cut to the
// length of an e-mail, plus the week's core papers from the radar. Chinese only, kept out of
// search (config.ts): the full issue at /news/<week>/ is the page to index.
//
// Everything comes from data/news/site.json (via news_pages.mjs, so takedowns apply) and the
// radar's site data (via paper_pages.mjs); this module only chooses and orders.
import { DATA_DIR, loadRadar } from './paper_pages.mjs'
import { HIDDEN_FILE, NEWS_FILE, eventView, loadNews } from './news_pages.mjs'
import { SHORT } from '../../docs/.vitepress/theme/components/radar/paperFilters.mjs'
import { newsRange, newsWeekNo } from '../../docs/.vitepress/theme/components/news/newsText.mjs'

export const DIGEST = {
  others: 6, // 其他值得一看
  papers: 5, // 本周论文
  domains: 2, // field labels per story or paper
  orgs: 2, // institutions per paper
}

// A school or department alone ("School of Economics") does not say which university.
export const VAGUE_ORG = /^(school|department|dept\.?|faculty|college|institute|center|centre|division|graduate school|laboratory|lab)\b/i

// Names too common to tell two stories apart (see sameStory).
const COMMON = new Set(['openai', 'anthropic', 'google', 'amazon', 'microsoft', 'nvidia', 'meta', 'apple', 'deepseek',
  'chatgpt', 'claude', 'gemini', 'bitcoin', 'agent', 'agents', 'agentic', 'fintech', 'bank', 'banks', 'fund', 'funds',
  'bloomberg', 'reuters', 'cnbc', 'llms', 'model', 'models', 'data', 'cloud', 'quick', 'bedrock', 'agentcore'])
const names = (text) => new Set((String(text).match(/[A-Za-z][A-Za-z0-9-]{3,}/g) || []).map((w) => w.toLowerCase()).filter((w) => !COMMON.has(w)))

/**
 * True when `text` is the same story as one of the top stories under another headline: the
 * news collector keeps them apart when the angle differs (a sell-off "on Nscale's pause" next
 * to "Nscale pauses its project"), but in a five-minute read the second one is a repeat. Two
 * stories count as the same when their Chinese summaries share an uncommon Latin-script name
 * (a company or person: Chinese summaries keep those in Latin letters).
 */
export function sameStory(text, topTexts) {
  const own = names(text)
  return topTexts.some((t) => [...names(t)].some((w) => own.has(w)))
}

const short = (ids) => (ids || []).filter((id) => id && id !== 'none').slice(0, DIGEST.domains).map((id) => SHORT[id] || id)

function story(event) {
  const view = eventView(event, 'zh')
  if (!view) return null
  return { key: view.key, id: view.id, day: view.day, kind: view.kind, kindName: view.kindName, text: view.text, en: event.en || '',
    domains: short(event.domains), links: view.links.slice(0, 3).map(({ name, url }) => ({ name, url })) }
}

/** Institutions to show: registered ones first (Chinese name when known), vague school names dropped. */
export function paperOrgs(record, detail) {
  const fromDetail = (detail?.ins || []).filter((i) => i?.n && !VAGUE_ORG.test(i.ne || i.n)).map((i) => i.n)
  const list = fromDetail.length ? fromDetail : (record.f || []).filter((n) => n && !VAGUE_ORG.test(n))
  return [...new Set(list)]
}

function paperItem({ record, detail }) {
  const orgs = paperOrgs(record, detail)
  const authors = (detail?.au?.length ? detail.au.map((a) => a.n) : record.a || []).filter(Boolean)
  return {
    id: record.id, title: record.t || record.id, date: record.d || '', summary: record.tl || record.z || '',
    orgs: orgs.slice(0, DIGEST.orgs), moreOrgs: orgs.length > DIGEST.orgs,
    authors: orgs.length ? [] : authors.slice(0, 2), moreAuthors: !orgs.length && authors.length > 2,
    domains: short(record.fd),
  }
}

/** The week's papers: core ones (relevance 3) by focus score; the week's others if it has no core paper. */
export function weekPapers(from, to, dir = DATA_DIR) {
  const radar = loadRadar(dir)
  if (!radar) return { papers: [], total: 0, core: 0, onlyCore: true }
  const inWeek = radar.papers.filter(({ record }) => record.d >= from && record.d <= to)
  const core = inWeek.filter(({ record }) => record.r === 3)
  const pool = core.length ? core : inWeek
  const ranked = [...pool].sort((a, b) => (b.record.fo?.s || 0) - (a.record.fo?.s || 0) || b.record.d.localeCompare(a.record.d) || a.record.id.localeCompare(b.record.id))
  return { papers: ranked.slice(0, DIGEST.papers).map(paperItem), total: inWeek.length, core: core.length, onlyCore: Boolean(core.length) }
}

/** One digest: the issue's top stories, a few more by score, and the week's papers. */
export function digestView(week, news, dir = DATA_DIR) {
  const own = news.events.filter((e) => e.week === week.id)
  const byKey = new Map(own.map((e) => [e.key, e]))
  const top = week.picks.map((k) => byKey.get(k)).filter(Boolean).map(story).filter(Boolean)
  const topTexts = top.map((s) => s.text)
  const others = own.filter((e) => !week.picks.includes(e.key))
    .sort((a, b) => (b.score || 0) - (a.score || 0) || b.day.localeCompare(a.day) || a.key.localeCompare(b.key))
    .filter((e) => !sameStory(e.zh, topTexts))
    .map(story).filter(Boolean).slice(0, DIGEST.others)
  const radar = weekPapers(week.from, week.to, dir)
  return {
    id: week.id, issue: week.issue, weekNo: newsWeekNo(week).no, from: week.from, to: week.to, current: Boolean(week.current), today: news.today || '',
    range: newsRange('zh', week), collected: week.collected, sources: week.sources, relevant: week.relevant, events: week.events,
    top, others, papers: radar.papers, paperTotal: radar.total, paperCore: radar.core, onlyCore: radar.onlyCore,
    title: weeklyTitle(week), headline: top[0]?.text || others[0]?.text || '',
  }
}

// Named by week ('第 50 周', see newsWeekNo), like the WeChat edition and the /news/<year>-w<week>/ address.
export const weeklyTitle = (week) => `AI × 金融周报 第 ${newsWeekNo(week).no} 周`
export const weeklyPath = (id) => `/weekly/${id}/`

/** The search-result summary of one digest (the page is noindex, but shares and tabs show it). */
export function weeklyDescription(d) {
  const lead = d.headline ? `本期头条：${d.headline.replace(/。$/, '')}。` : ''
  return `${d.range}的全球 AI × 金融要闻和值得读的论文，5 分钟读完。${lead}`.slice(0, 150)
}

/** Routes for docs/weekly/[week]/index.md: every news issue, newest first. */
export function weeklyRoutes(file = NEWS_FILE, hiddenFile = HIDDEN_FILE, dir = DATA_DIR) {
  const news = loadNews(file, hiddenFile)
  if (!news) return []
  const list = news.weeks.map((w) => digestView(w, news, dir))
  return list.map((d, i) => ({ params: { week: d.id, weekly: { ...d, newer: list[i - 1]?.id || '', older: list[i + 1]?.id || '' } } }))
}

/** The /weekly/ page: every issue with its headline. */
export function weeklyIndex(file = NEWS_FILE, hiddenFile = HIDDEN_FILE, dir = DATA_DIR) {
  return weeklyRoutes(file, hiddenFile, dir).map(({ params: { weekly: d } }) => ({
    id: d.id, issue: d.issue, weekNo: d.weekNo, range: d.range, current: d.current, today: d.today, headline: d.headline,
    events: d.events, papers: d.paperTotal,
  }))
}
