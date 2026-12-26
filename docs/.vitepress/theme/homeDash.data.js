// The home page's dashboard (HomePage.vue): only the few numbers and lines it shows, counted at
// build time, so the home page does not carry the news index, the library catalog or the
// conference dashboards themselves.
//   news[code]:   today's stories (the first few) and this week's top stories
//   library:      how many items each part of the library has
//   accepted:     radar papers confirmed on a conference's accepted-paper list, and by conference
//   ai:           share of AI-related papers at one finance conference, by year
//   domains:      radar papers per finance domain (largest first), weeks: papers added per week
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from '../../../scripts/site/lib.mjs'
import { newsIndex } from '../../../scripts/site/news_pages.mjs'
import { weeklyIndex, weeklyPath } from '../../../scripts/site/weekly_digest.mjs'
import { loadRadar } from '../../../scripts/site/paper_pages.mjs'
import { LOCALES } from '../locales.mjs'
import { reportCatalog, conferenceSummary, journalPapers, overseasResearch, researchSummary } from './library.data.js'
import { conferenceDashboards } from './conferences.data.js'

const NEWS_SHOWN = 5
const WEEK_TOPS = 3
const WEEKS_SHOWN = 12
const AI_CONF = 'afa'

export function homeNewsList(code) {
  const index = newsIndex(code)
  const day = index.days?.[0]
  if (!day?.events?.length) return null
  const week = index.current
  // The Chinese weekly digest has its own page; other languages link to the week's news page.
  const digest = code === 'zh' ? weeklyIndex().find((w) => w.current) : null
  return {
    day: day.day, label: day.label, count: day.events.length,
    list: day.events.slice(0, NEWS_SHOWN).map((e) => ({ id: e.id, text: e.text, kind: e.kindName || '', sources: e.sources || 0 })),
    week: week ? {
      issue: week.issue, events: week.events, papers: digest?.papers ?? null, range: digest?.range || week.range || '',
      tops: (week.top || []).slice(0, WEEK_TOPS).map((e) => e.text), href: digest ? weeklyPath(digest.id) : `/news/${week.id}/`,
    } : null,
  }
}

export function aiShare(boards = conferenceDashboards(), conf = AI_CONF) {
  const b = boards?.confs?.find((c) => c.conf === conf)
  if (!b) return null
  const years = b.years.filter((y) => b.byYear[y]?.papers)
  return { conf, name: b.name, name_en: b.name_en, years, share: years.map((y) => Math.round(1000 * b.byYear[y].ai / b.byYear[y].papers) / 10), papers: years.map((y) => b.byYear[y].papers) }
}

/** Radar papers a conference's own accepted-paper list confirms (v.o === 1), and the conferences, most papers first. */
export function acceptedAtConferences(radar = loadRadar()) {
  const names = new Map()
  for (const { record } of radar?.papers || []) {
    const v = record.v
    if (v?.k === 'conference' && v.o === 1 && v.n) names.set(v.n, (names.get(v.n) || 0) + 1)
  }
  return { count: [...names.values()].reduce((a, b) => a + b, 0), venues: [...names].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n })) }
}

export function radarFacets(file = join(ROOT, 'docs', 'public', 'arxiv-data', 'stats.json')) {
  if (!existsSync(file)) return { domains: [], weeks: [] }
  const f = JSON.parse(readFileSync(file, 'utf8')).facets || {}
  const total = f.dims?.finance_domains?.total || {}
  const weekly = f.total?.weekly || []
  return {
    domains: Object.entries(total).filter(([id]) => id !== 'general').map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n),
    weeks: (f.weeks || []).map((w, i) => ({ w, n: weekly[i] || 0 })).slice(-WEEKS_SHOWN),
  }
}

function industryCounts() {
  const file = join(ROOT, 'data/industry/industry.json')
  if (!existsSync(file)) return null
  const d = JSON.parse(readFileSync(file, 'utf8'))
  return { companies: d.companies.length, applications: d.applications.length, labs: d.labs.length, protocols: d.protocols.length }
}

export default {
  watch: ['../../../data/news/site.json', '../../../data/news/hidden.yaml', '../../../data/library/external.json', '../../../data/overseas/site.json',
    '../../../data/journals/site.json', '../../../data/conferences/site.json', '../../../data/conferences/dashboard.json', '../../../data/research/scholars.json', '../../../data/industry/industry.json', '../../public/arxiv-data/stats.json', '../../public/arxiv-data/manifest.json'],
  load() {
    const reports = reportCatalog().items
    const journals = journalPapers()
    const overseas = overseasResearch()
    const conf = conferenceSummary()
    return {
      news: Object.fromEntries(LOCALES.map((l) => [l.code, homeNewsList(l.code)])),
      library: {
        reports: reports.length, brokers: new Set(reports.map((r) => r.b).filter(Boolean)).size, withCode: reports.filter((r) => r.c?.length).length,
        overseas: overseas.items.length, institutions: overseas.sources.length,
        journals: journals.items.length, journalCount: journals.sources.length,
        conferences: conf.count, boards: conf.boards.length,
        scholars: researchSummary().scholars?.count || 0,
      },
      // 产业专题的条数（首页「资本与产业」块用；整份数据只放在 /industry/ 各页）
      industry: industryCounts(),
      accepted: acceptedAtConferences(),
      ai: aiShare(),
      ...radarFacets(),
    }
  },
}
