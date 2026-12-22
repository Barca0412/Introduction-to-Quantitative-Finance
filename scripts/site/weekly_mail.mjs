// Data for the weekly e-mail: one JSON file per news week in docs/public/weekly-mail/<week>.json,
// deployed with the site. The sender on the server (scripts/site/subscribe/weekly_mail.py) reads it
// and picks, for every reader, the stories and papers that fit the reader's interests.
//
//   node scripts/site/weekly_mail.mjs            write the files (part of `npm run docs:gen`)
//
// The site only chooses what a reader may get; who gets what is decided on the server, because
// only the server knows the readers. Everything in these files is already public on the site:
// the news issue (/news/<week>/) and the radar's paper pages.
//
// "本站新内容" (what the site itself gained, shown to every reader between the week's summary and its top
// stories) is written by the editors in data/weekly-mail/site-news.json: one entry per item, with the day it
// went live, a short title, one sentence for readers and the page on the site, and the same title and sentence
// in English (title_en, text_en) for readers who get the English mail; the English mail leaves out an item without them. A week's mail carries the
// entries whose day falls in that week, at most four, in the file's order. Only what readers can use goes
// in: new sections, pages, sources, lessons; not deployment, search metadata or the admin pages.
//
// Overrides for tests: WEEKLY_MAIL_OUT_DIR.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_DIR, loadRadar } from './paper_pages.mjs'
import { paperSitePath } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'
import { HIDDEN_FILE, NEWS_FILE, eventView, loadNews } from './news_pages.mjs'
import { VAGUE_ORG, paperOrgs, sameStory, weeklyPath, weeklyTitle } from './weekly_digest.mjs'
import { newsRange, newsWeekNo, newsWeekPath } from '../../docs/.vitepress/theme/components/news/newsText.mjs'

export const MAIL = {
  version: 1,
  others: 14, // more stories than one mail shows (6): the sender moves a reader's fields to the front
  site: 4, // items of "本站新内容" per mail
  orgs: 2, // institutions per paper
  links: 3, // sources per story
}
export const SITE_NEWS_FILE = fileURLToPath(new URL('../../data/weekly-mail/site-news.json', import.meta.url))
export const OUT_DIR = process.env.WEEKLY_MAIL_OUT_DIR || fileURLToPath(new URL('../../docs/public/weekly-mail/', import.meta.url))

const ids = (list) => (list || []).filter((id) => id && id !== 'none')

// Readers choose the language of their mail (Chinese or English): every story, paper and site item carries both.
function story(event) {
  const view = eventView(event, 'zh')
  if (!view) return null
  const en = eventView(event, 'en')
  return {
    text: view.text, en: event.en || '', day: view.day, kind: view.kindName, domains: ids(event.domains),
    score: event.score || 0,
    links: view.links.slice(0, MAIL.links).map(({ name, url }, i) => ({ name, nameEn: en?.links[i]?.name || name, url })),
  }
}

/** The institutions under their English names, for the English mail. */
function paperOrgsEn(record, detail) {
  const fromDetail = (detail?.ins || []).filter((i) => (i?.ne || i?.n) && !VAGUE_ORG.test(i.ne || i.n)).map((i) => i.ne || i.n)
  const list = fromDetail.length ? fromDetail : (record.f || []).filter((n) => n && !VAGUE_ORG.test(n))
  return [...new Set(list)]
}

function paper({ record, detail }) {
  const orgs = paperOrgs(record, detail)
  const orgsEn = paperOrgsEn(record, detail)
  const authors = (detail?.au?.length ? detail.au.map((a) => a.n) : record.a || []).filter(Boolean)
  return {
    id: record.id, title: record.t || record.id, summary: record.tl || record.z || '', summaryEn: record.te || '', date: record.d || '',
    orgsEn: orgsEn.slice(0, MAIL.orgs), moreOrgsEn: orgsEn.length > MAIL.orgs,
    url: paperSitePath(record.id),
    orgs: orgs.slice(0, MAIL.orgs), moreOrgs: orgs.length > MAIL.orgs,
    authors: orgs.length ? [] : authors.slice(0, 2), moreAuthors: !orgs.length && authors.length > 2,
    fd: ids(record.fd), tt: ids(record.tt), r: record.r || 0, score: record.fo?.s || 0,
  }
}

/** The editors' list of what the site gained (see the top of this file); [] when there is none. */
export function loadSiteNews(file = SITE_NEWS_FILE) {
  if (!existsSync(file)) return []
  const items = JSON.parse(readFileSync(file, 'utf8'))
  if (!Array.isArray(items)) throw new Error(`${file}: expected a list`)
  items.forEach((x, i) => {
    for (const key of ['date', 'title', 'text', 'url']) {
      if (typeof x?.[key] !== 'string' || !x[key].trim()) throw new Error(`${file}: item ${i + 1} needs "${key}"`)
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) throw new Error(`${file}: item ${i + 1}: date is YYYY-MM-DD`)
    if (!x.url.startsWith('/')) throw new Error(`${file}: item ${i + 1}: url is a path on the site, starting with /`)
  })
  return items
}

/** Everything one week's mail can draw on: the issue's top stories, more stories by score, all the week's papers,
 *  and what the site itself gained that week. */
export function mailData(week, news, dir = DATA_DIR, siteNews = []) {
  const own = news.events.filter((e) => e.week === week.id)
  const byKey = new Map(own.map((e) => [e.key, e]))
  const top = week.picks.map((k) => byKey.get(k)).filter(Boolean).map(story).filter(Boolean)
  const topTexts = top.map((s) => s.text)
  const others = own.filter((e) => !week.picks.includes(e.key))
    .sort((a, b) => (b.score || 0) - (a.score || 0) || b.day.localeCompare(a.day) || a.key.localeCompare(b.key))
    .filter((e) => !sameStory(e.zh, topTexts))
    .map(story).filter(Boolean).slice(0, MAIL.others)
  const radar = loadRadar(dir)
  const inWeek = (radar?.papers || []).filter(({ record }) => record.d >= week.from && record.d <= week.to)
  // core papers first, then by focus score: the order the sender walks through
  const papers = inWeek.map(paper).sort((a, b) => b.r - a.r || b.score - a.score || b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
  return {
    version: MAIL.version, id: week.id, weekNo: newsWeekNo(week).no, from: week.from, to: week.to,
    current: Boolean(week.current), today: news.today || '', range: newsRange('zh', week), title: weeklyTitle(week),
    stats: { sources: week.sources, collected: week.collected, relevant: week.relevant, events: week.events,
      papers: papers.length, core: papers.filter((p) => p.r === 3).length },
    links: { issue: newsWeekPath('zh', week.id), weekly: weeklyPath(week.id), radar: '/arxiv/',
      issueEn: newsWeekPath('en', week.id), radarEn: '/en/arxiv/' },
    top, others, papers,
    site: siteNews.filter((x) => x.date >= week.from && x.date <= week.to).slice(0, MAIL.site)
      .map(({ date, title, text, url, title_en: titleEn, text_en: textEn }) => ({ date, title, text, url, titleEn: titleEn || '', textEn: textEn || '' })),
  }
}

/** One file per news week; weeks that are gone lose their file. Returns the ids written. */
export function writeMailData(outDir = OUT_DIR, file = NEWS_FILE, hiddenFile = HIDDEN_FILE, dir = DATA_DIR, siteFile = SITE_NEWS_FILE) {
  rmSync(outDir, { recursive: true, force: true })
  const news = loadNews(file, hiddenFile)
  if (!news) return []
  const siteNews = loadSiteNews(siteFile)
  mkdirSync(outDir, { recursive: true })
  return news.weeks.map((week) => {
    writeFileSync(join(outDir, `${week.id}.json`), JSON.stringify(mailData(week, news, dir, siteNews)))
    return week.id
  })
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const written = writeMailData()
  console.log(written.length ? `weekly mail data: ${written.join(', ')}` : 'weekly mail data: no news data, nothing written')
}
