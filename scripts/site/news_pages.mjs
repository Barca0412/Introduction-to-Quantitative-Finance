// The news pages (/news/, /news/<week>/, one page per story at /news/item/<id>/, and the same
// under /en/), built from
// data/news/site.json (scripts/news/site_data.py). This module only arranges what is in
// that file; every summary and link comes from it.
//
// data/news/hidden.yaml takes items down: an event key or a source link listed there is
// left out of every page and feed at the next build.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { NEWS_GROUPS, NEWS_KINDS, groupName, kindName, newsDay, newsFeedPath, newsItemPath, newsPath, newsRange, newsShortDay, newsWeekName, newsWeekPath, newsWeekTitle, weekdayShort } from '../../docs/.vitepress/theme/components/news/newsText.mjs'
import { loadRadar, weekSummaries } from './paper_pages.mjs'
import { paperSlug } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'

export const NEWS_FILE = fileURLToPath(new URL('../../data/news/site.json', import.meta.url))
export const HIDDEN_FILE = fileURLToPath(new URL('../../data/news/hidden.yaml', import.meta.url))
export const SOURCES_FILE = fileURLToPath(new URL('../news/sources.yaml', import.meta.url))
// Related stories and papers per story page, worked out before the build (scripts/site/news_related.mjs).
export const RELATED_FILE = fileURLToPath(new URL('../../data/news/related.json', import.meta.url))
const LATEST_DAYS = 7
const DAY_MS = 86_400_000

const cache = new Map()

/** Event keys and URLs taken down (data/news/hidden.yaml). */
export function readHidden(file = HIDDEN_FILE) {
  if (!existsSync(file)) return { keys: new Set(), urls: new Set() }
  const data = parseYaml(readFileSync(file, 'utf8')) || {}
  const list = (field) => new Set((data[field] || []).map((entry) => String(typeof entry === 'object' ? entry.key ?? entry.url : entry).trim()).filter(Boolean))
  return { keys: list('keys'), urls: list('urls') }
}

/**
 * A story's page id. scripts/news/site_data.py fixes it ("<day>-<event key>", kept in
 * data/news/ids.json); site data written before page ids existed gets the same form here.
 */
export const eventId = (event) => event.id || `${event.day}-${String(event.key).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'story'}`

/** The site data with the hidden events and links removed, or null when there is none yet. */
export function loadNews(file = NEWS_FILE, hiddenFile = HIDDEN_FILE) {
  const key = `${file}|${hiddenFile}`
  if (cache.has(key)) return cache.get(key)
  let data = null
  if (existsSync(file)) {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const hidden = readHidden(hiddenFile)
    const events = (raw.events || []).filter((e) => !hidden.keys.has(e.key))
      .map((e) => {
        const links = (e.links || []).filter((l) => !hidden.urls.has(l.url))
        // A taken-down first link cannot stay the official release; the earliest of the rest is.
        const origin = links[0] && links[0].url === e.links?.[0]?.url ? e.origin || (links[0].official ? 'official' : 'earliest') : links[0]?.official ? 'official' : 'earliest'
        return { ...e, id: eventId(e), links, origin }
      })
      .filter((e) => e.links.length)
    const kept = new Set(events.map((e) => e.key))
    const ids = new Set(events.map((e) => e.id))
    // Ids merged into another story: only to a story that is still shown.
    const redirects = Object.fromEntries(Object.entries(raw.redirects || {}).filter(([old, to]) => ids.has(to) && !ids.has(old)))
    const weeks = (raw.weeks || []).map((w) => {
      const own = events.filter((e) => e.week === w.id)
      return { ...w, events: own.length, picks: (w.picks || []).filter((k) => kept.has(k)) }
    })
    data = { ...raw, weeks, events, redirects }
  }
  cache.set(key, data)
  return data
}

/** One event as a page shows it in language `code` (null when it has no text in that language). */
export function eventView(event, code) {
  const text = code === 'zh' ? event.zh : event.en
  if (!text) return null
  return {
    id: eventId(event), key: event.key, day: event.day, kind: event.kind, kindName: kindName(code, event.kind),
    text, sources: event.sources,
    links: event.links.map(({ name, name_en: nameEn, url, title, official, paywall }) => ({ name: code === 'zh' ? name : nameEn || name, url, title, official: Boolean(official), paywall: Boolean(paywall) })),
  }
}

// ---- One page per story (/news/item/<id>/) ----------------------------------------------
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }
// A report's time in Beijing time, the time the news pages use: '2026-12-16 03:23'.
const beijing = (iso) => {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? '' : new Date(ms + 8 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ')
}

/** Related stories and papers per story id (scripts/site/news_related.mjs); empty without the file. */
export function readRelated(file = RELATED_FILE) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {} } catch { return {} }
}

const domainNames = (radar, ids, code) => {
  const list = radar?.taxonomy?.finance_domains || []
  const byId = new Map((Array.isArray(list) ? list : []).map((d) => [d.id, d]))
  return (ids || []).filter((id) => id && id !== 'general').map((id) => {
    const d = byId.get(id)
    return d ? (code === 'zh' ? d.zh || id : d.en || d.zh || id) : ''
  }).filter(Boolean)
}

function paperCard(radar, id, code) {
  const record = radar?.papers.find((p) => p.record.id === id)?.record
  if (!record) return null
  const summary = code === 'zh' ? record.tl || record.z || '' : record[`t${code[0]}`] || ''
  return { slug: paperSlug(record.id), title: record.t || record.id, summary: clip(summary, 120) }
}

/**
 * Everything one story page shows in language `code` (null when the story has no text in it):
 * our summary in both languages, the first link as the most original report we have, the other
 * reports by time, the stories and papers next to it, and the stories before and after it in the
 * same week. Every word on the page is ours or the source's own headline.
 */
export function itemView(event, news, code, related = {}, radar = null) {
  const view = eventView(event, code)
  if (!view) return null
  const link = (l) => ({
    name: code === 'zh' ? l.name : l.name_en || l.name, url: l.url, title: l.title, lang: l.lang || 'en', host: host(l.url),
    official: Boolean(l.official), paywall: Boolean(l.paywall), published: l.published || '', time: l.published ? (l.approx ? beijing(l.published).slice(0, 10) : beijing(l.published)) : '',
  })
  const links = event.links.map(link)
  const week = news.weeks.find((w) => w.id === event.week)
  const sameWeek = news.events.filter((e) => e.week === event.week && (code === 'zh' ? e.zh : e.en))
  const at = sameWeek.findIndex((e) => e.id === event.id)
  const neighbour = (e) => (e ? { id: e.id, text: eventView(e, code).text } : null)
  const byId = new Map(news.events.map((e) => [e.id, e]))
  const rel = (related.news?.[event.id] || []).map((id) => byId.get(id)).filter((e) => e && eventView(e, code)).slice(0, 4)
    .map((e) => { const v = eventView(e, code); return { id: e.id, day: e.day, kind: e.kind, kindName: v.kindName, text: v.text, source: v.links[0]?.name || '' } })
  const papers = (related.papers?.[event.id] || []).map((id) => paperCard(radar, id, code)).filter(Boolean).slice(0, 3)
  return {
    id: event.id, key: event.key, day: event.day, kind: event.kind, kindName: view.kindName,
    text: view.text, other: code === 'zh' ? event.en || '' : '',
    week: event.week, weekName: week ? newsWeekName(code, week) : '',
    domains: domainNames(radar, event.domains, code),
    sources: event.sources,
    origin: { type: event.origin === 'official' ? 'official' : 'earliest', ...links[0] },
    reports: links.slice(1),
    related: rel, papers,
    newer: neighbour(sameWeek[at - 1]), older: neighbour(sameWeek[at + 1]),
  }
}

/** The search description of a story page: the summary, then where it is from. */
export function itemDescription(item, code) {
  const from = code === 'zh'
    ? `来源：${item.origin.name}${item.sources > 1 ? `等 ${item.sources} 家` : ''}，附原文链接。`
    : ` Source: ${item.origin.name}${item.sources > 1 ? ` and ${item.sources - 1} more` : ''}, with links to the original reports.`
  return clip(`${item.text}${from}`, code === 'zh' ? 120 : 200)
}

/**
 * Routes for docs/<lang>/news/item/[id]/index.md: a page per story with text in that language,
 * and a forwarding page for each id that was merged into another story (site_data.py, redirects).
 */
const itemCache = new Map()
export function newsItemRoutes(code, file = NEWS_FILE, hiddenFile = HIDDEN_FILE, relatedFile = RELATED_FILE) {
  const key = `${code}|${file}|${hiddenFile}|${relatedFile}`
  if (!itemCache.has(key)) itemCache.set(key, buildItemRoutes(code, file, hiddenFile, relatedFile))
  return itemCache.get(key)
}

function buildItemRoutes(code, file, hiddenFile, relatedFile) {
  const news = loadNews(file, hiddenFile)
  if (!news) return []
  const related = readRelated(relatedFile)
  let radar = null
  try { radar = loadRadar() } catch { radar = null }
  const routes = news.events.map((e) => itemView(e, news, code, related, radar)).filter(Boolean)
    .map((item) => ({ params: { id: item.id, newsItem: item, description: itemDescription(item, code) } }))
  const shown = new Set(routes.map((r) => r.params.id))
  for (const [old, to] of Object.entries(news.redirects || {})) {
    if (shown.has(to)) routes.push({ params: { id: old, newsRedirect: { to, path: newsItemPath(code, to) } } })
  }
  return routes
}

/** Site paths of the forwarding pages (config.ts: out of the sitemap, noindex, canonical to the story). */
export function newsRedirectPaths(codes, file = NEWS_FILE, hiddenFile = HIDDEN_FILE) {
  const news = loadNews(file, hiddenFile)
  const out = new Map()
  for (const code of codes) for (const [old, to] of Object.entries(news?.redirects || {})) out.set(newsItemPath(code, old), newsItemPath(code, to))
  return out
}

/** How many events of each kind (all five, in order). */
export const kindCounts = (events, code) => NEWS_KINDS.map((kind) => ({ kind, name: kindName(code, kind), n: events.filter((e) => e.kind === kind).length }))

/** One bar per day of the week starting on `from` (Mon-Sun); days after `today` are marked as still to come. */
export function dayBars(from, events, code, today = '') {
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(Date.parse(`${from}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10)
    return { day, label: weekdayShort(code, day), short: newsShortDay(code, day), n: events.filter((e) => e.day === day).length, today: day === today, future: Boolean(today) && day > today }
  })
}

/** The source list by group (scripts/news/sources.yaml): [{ group, name, count, names }]. Sources on trial are left out. */
export function sourceGroups(code, file = SOURCES_FILE) {
  if (!existsSync(file)) return []
  const sources = ((parseYaml(readFileSync(file, 'utf8')) || {}).sources || []).filter((s) => !s.trial)
  return NEWS_GROUPS.map((group) => {
    const own = sources.filter((s) => s.group === group)
    const names = [...new Set(own.map((s) => (code === 'zh' ? s.name : s.name_en || s.name)))]
    return { group, name: groupName(code, group), count: own.length, names }
  }).filter((g) => g.count)
}

/** The paper radar's numbers for the same week, for the link from a news issue (null without radar data). */
function radarWeeks() {
  try { return new Map(weekSummaries().map((w) => [w.id, { papers: w.papers, core: w.coreCount, from: w.from }])) } catch { return new Map() }
}

/** A week's issue: 本周要闻 first, then the other events by kind. */
export function weekView(week, news, code) {
  const own = news.events.filter((e) => e.week === week.id).map((e) => eventView(e, code)).filter(Boolean)
  const byKey = new Map(own.map((e) => [e.key, e]))
  const top = week.picks.map((k) => byKey.get(k)).filter(Boolean)
  const rest = own.filter((e) => !week.picks.includes(e.key))
  const sections = NEWS_KINDS.map((kind) => ({ kind, name: kindName(code, kind), events: rest.filter((e) => e.kind === kind) })).filter((s) => s.events.length)
  const today = news.today || ''
  return { ...week, shown: own.length, top, sections, kinds: kindCounts(own, code), bars: dayBars(week.from, own, code, week.current ? today : ''), radar: radarWeeks().get(week.id) || null }
}

/** Routes for docs/<lang>/news/[week]/index.md: every week with something to show in that language. */
export function newsWeekRoutes(code, file = NEWS_FILE, hiddenFile = HIDDEN_FILE) {
  const news = loadNews(file, hiddenFile)
  if (!news) return []
  const list = news.weeks.map((w) => weekView(w, news, code))
  return list.map((week, i) => ({ params: { week: week.id, news: { ...week, title: newsWeekTitle(code, week), newer: list[i - 1]?.id || '', older: list[i + 1]?.id || '' } } }))
}

/** The /news/ page: the last 7 days by day (newest first), and the list of issues. */
export function newsIndex(code, file = NEWS_FILE, hiddenFile = HIDDEN_FILE) {
  const news = loadNews(file, hiddenFile)
  if (!news) return { today: '', days: [], weeks: [], count: 0, current: null, groups: sourceGroups(code), sourceTotal: sourceGroups(code).reduce((n, g) => n + g.count, 0) }
  const today = news.today || news.generated_at?.slice(0, 10) || ''
  const first = today ? new Date(Date.parse(`${today}T00:00:00Z`) - (LATEST_DAYS - 1) * DAY_MS).toISOString().slice(0, 10) : ''
  const recent = news.events.filter((e) => e.day >= first).map((e) => eventView(e, code)).filter(Boolean)
  const byDay = new Map()
  for (const e of recent) {
    if (!byDay.has(e.day)) byDay.set(e.day, [])
    byDay.get(e.day).push(e)
  }
  const days = [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([day, events]) => ({ day, label: newsDay(code, day), short: newsShortDay(code, day), weekday: weekdayShort(code, day), events }))
  const weeks = news.weeks.map((w) => ({ id: w.id, issue: w.issue, from: w.from, to: w.to, current: w.current, events: w.events, title: newsWeekTitle(code, w), range: newsRange(code, w) }))
  const current = news.weeks[0] ? weekView(news.weeks[0], news, code) : null
  const groups = sourceGroups(code)
  return { today, days, weeks, count: recent.length, generated: news.generated_at || '', current, groups, sourceTotal: groups.reduce((n, g) => n + g.count, 0) }
}

/** Map site path -> content of every news page, for its "last changed" date (page_dates.mjs). */
export function newsPageContents(codes, file = NEWS_FILE, hiddenFile = HIDDEN_FILE) {
  const out = new Map()
  for (const code of codes) {
    const routes = newsWeekRoutes(code, file, hiddenFile)
    for (const { params } of routes) {
      const { current, newer, older, ...issue } = params.news
      out.set(newsWeekPath(code, params.week), issue)
    }
    for (const { params } of newsItemRoutes(code, file, hiddenFile)) {
      if (params.newsItem) { const { newer, older, ...item } = params.newsItem; out.set(newsItemPath(code, params.id), item) }
    }
    if (routes.length) out.set(newsPath(code), newsIndex(code, file, hiddenFile).days)
  }
  return out
}

// ---- RSS (/news/feed.xml, /en/news/feed.xml) ---------------------------------------------
const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const rfc822 = (iso) => new Date(`${iso}T00:00:00Z`).toUTCString()

/**
 * RSS 2.0 of the newest `count` events in language `code`; each item links to the first source.
 * Without news data (before the first collection run, or if the data could not be fetched)
 * it is a valid feed with no items: the news pages always link to it, and the link check of
 * the site build fails on a missing file.
 */
export function newsFeedXml(code, origin, { file = NEWS_FILE, hiddenFile = HIDDEN_FILE, count = 60, base = origin } = {}) {
  const news = loadNews(file, hiddenFile)
  const zh = code === 'zh'
  const events = (news?.events || []).map((e) => eventView(e, code)).filter(Boolean).slice(0, count)
  const items = events.map((e) => {
    // The story's own page, where the original and every other report are linked.
    const link = `${base}${newsItemPath(code, e.id)}`
    const via = e.links.map((l) => l.name).join(zh ? '、' : ', ')
    return [
      '    <item>',
      `      <title>${xml(e.text)}</title>`,
      `      <link>${xml(link)}</link>`,
      `      <guid isPermaLink="false">${xml(`news-${e.key}-${e.day}`)}</guid>`,
      `      <pubDate>${rfc822(e.day)}</pubDate>`,
      `      <description>${xml(`${e.text} ${zh ? '来源：' : 'Source: '}${via}`)}</description>`,
      `      <category>${xml(e.kindName)}</category>`,
      '    </item>',
    ].join('\n')
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${zh ? 'AI × 金融资讯' : 'AI in Finance News'}</title>`,
    `    <link>${origin}${newsPath(code)}</link>`,
    `    <atom:link href="${origin}${newsFeedPath(code)}" rel="self" type="application/rss+xml"/>`,
    `    <description>${xml(zh ? '每天从监管机构、央行、金融机构、AI 公司和财经媒体收集与 AI × 金融有关的新闻，每条一句话概括并附原文链接。' : 'AI-in-finance news from regulators, central banks, financial firms, AI companies and the press, one line each with links to the original reports.')}</description>`,
    `    <language>${zh ? 'zh-CN' : 'en'}</language>`,
    ...(events[0] ? [`    <lastBuildDate>${rfc822(events[0].day)}</lastBuildDate>`] : []),
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n')
}
