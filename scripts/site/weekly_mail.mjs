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
// Overrides for tests: WEEKLY_MAIL_OUT_DIR.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_DIR, loadRadar } from './paper_pages.mjs'
import { paperSitePath } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'
import { HIDDEN_FILE, NEWS_FILE, eventView, loadNews } from './news_pages.mjs'
import { paperOrgs, sameStory, weeklyPath, weeklyTitle } from './weekly_digest.mjs'
import { newsRange, newsWeekNo, newsWeekPath } from '../../docs/.vitepress/theme/components/news/newsText.mjs'

export const MAIL = {
  version: 1,
  others: 14, // more stories than one mail shows (6): the sender moves a reader's fields to the front
  orgs: 2, // institutions per paper
  links: 3, // sources per story
}
export const OUT_DIR = process.env.WEEKLY_MAIL_OUT_DIR || fileURLToPath(new URL('../../docs/public/weekly-mail/', import.meta.url))

const ids = (list) => (list || []).filter((id) => id && id !== 'none')

function story(event) {
  const view = eventView(event, 'zh')
  if (!view) return null
  return {
    text: view.text, en: event.en || '', day: view.day, kind: view.kindName, domains: ids(event.domains),
    score: event.score || 0, links: view.links.slice(0, MAIL.links).map(({ name, url }) => ({ name, url })),
  }
}

function paper({ record, detail }) {
  const orgs = paperOrgs(record, detail)
  const authors = (detail?.au?.length ? detail.au.map((a) => a.n) : record.a || []).filter(Boolean)
  return {
    id: record.id, title: record.t || record.id, summary: record.tl || record.z || '', date: record.d || '',
    url: paperSitePath(record.id),
    orgs: orgs.slice(0, MAIL.orgs), moreOrgs: orgs.length > MAIL.orgs,
    authors: orgs.length ? [] : authors.slice(0, 2), moreAuthors: !orgs.length && authors.length > 2,
    fd: ids(record.fd), tt: ids(record.tt), r: record.r || 0, score: record.fo?.s || 0,
  }
}

/** Everything one week's mail can draw on: the issue's top stories, more stories by score, all the week's papers. */
export function mailData(week, news, dir = DATA_DIR) {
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
    links: { issue: newsWeekPath('zh', week.id), weekly: weeklyPath(week.id), radar: '/arxiv/' },
    top, others, papers,
  }
}

/** One file per news week; weeks that are gone lose their file. Returns the ids written. */
export function writeMailData(outDir = OUT_DIR, file = NEWS_FILE, hiddenFile = HIDDEN_FILE, dir = DATA_DIR) {
  rmSync(outDir, { recursive: true, force: true })
  const news = loadNews(file, hiddenFile)
  if (!news) return []
  mkdirSync(outDir, { recursive: true })
  return news.weeks.map((week) => {
    writeFileSync(join(outDir, `${week.id}.json`), JSON.stringify(mailData(week, news, dir)))
    return week.id
  })
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const written = writeMailData()
  console.log(written.length ? `weekly mail data: ${written.join(', ')}` : 'weekly mail data: no news data, nothing written')
}
