// The news pages (/news/, /news/<week>/ and the same under /en/), built from
// data/news/site.json (scripts/news/site_data.py). This module only arranges what is in
// that file; every summary and link comes from it.
//
// data/news/hidden.yaml takes items down: an event key or a source link listed there is
// left out of every page and feed at the next build.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { NEWS_GROUPS, NEWS_KINDS, groupName, kindName, newsDay, newsFeedPath, newsPath, newsRange, newsShortDay, newsWeekPath, newsWeekTitle, weekdayShort } from '../../docs/.vitepress/theme/components/news/newsText.mjs'
import { weekSummaries } from './paper_pages.mjs'

export const NEWS_FILE = fileURLToPath(new URL('../../data/news/site.json', import.meta.url))
export const HIDDEN_FILE = fileURLToPath(new URL('../../data/news/hidden.yaml', import.meta.url))
export const SOURCES_FILE = fileURLToPath(new URL('../news/sources.yaml', import.meta.url))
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

/** The site data with the hidden events and links removed, or null when there is none yet. */
export function loadNews(file = NEWS_FILE, hiddenFile = HIDDEN_FILE) {
  const key = `${file}|${hiddenFile}`
  if (cache.has(key)) return cache.get(key)
  let data = null
  if (existsSync(file)) {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const hidden = readHidden(hiddenFile)
    const events = (raw.events || []).filter((e) => !hidden.keys.has(e.key))
      .map((e) => ({ ...e, links: (e.links || []).filter((l) => !hidden.urls.has(l.url)) }))
      .filter((e) => e.links.length)
    const kept = new Set(events.map((e) => e.key))
    const weeks = (raw.weeks || []).map((w) => {
      const own = events.filter((e) => e.week === w.id)
      return { ...w, events: own.length, picks: (w.picks || []).filter((k) => kept.has(k)) }
    })
    data = { ...raw, weeks, events }
  }
  cache.set(key, data)
  return data
}

/** One event as a page shows it in language `code` (null when it has no text in that language). */
export function eventView(event, code) {
  const text = code === 'zh' ? event.zh : event.en
  if (!text) return null
  return {
    key: event.key, day: event.day, kind: event.kind, kindName: kindName(code, event.kind),
    text, sources: event.sources,
    links: event.links.map(({ name, name_en: nameEn, url, title, official, paywall }) => ({ name: code === 'zh' ? name : nameEn || name, url, title, official: Boolean(official), paywall: Boolean(paywall) })),
  }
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

/** The source list by group (scripts/news/sources.yaml): [{ group, name, count, names }]. */
export function sourceGroups(code, file = SOURCES_FILE) {
  if (!existsSync(file)) return []
  const sources = (parseYaml(readFileSync(file, 'utf8')) || {}).sources || []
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
export function newsFeedXml(code, origin, { file = NEWS_FILE, hiddenFile = HIDDEN_FILE, count = 60 } = {}) {
  const news = loadNews(file, hiddenFile)
  const zh = code === 'zh'
  const events = (news?.events || []).map((e) => eventView(e, code)).filter(Boolean).slice(0, count)
  const items = events.map((e) => {
    const link = e.links[0].url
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
