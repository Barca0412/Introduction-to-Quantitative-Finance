// 个人主页「研究台」用的小份数据（Claude 12-28，本地预览）：最近的雷达论文、期刊新论文、
// 往后的截稿，以及「关注」能选的方向、期刊、会议。主页在浏览器里按读者的关注筛选。
// 只取每类最新的一小段，免得个人主页带上整站数据。
import { loadRadar } from '../../../scripts/site/paper_pages.mjs'
import { loadEvents } from '../../../scripts/site/events.mjs'
import { timeline, stageOf, upcoming } from './components/events/events.mjs'
import { journalPapers } from './library.data.js'
import { newsIndex } from '../../../scripts/site/news_pages.mjs'
import { LOCALES } from '../locales.mjs'

const RADAR_KEEP = 160
const JOURNAL_KEEP = 200
const DEADLINE_KEEP = 40
const NEWS_KEEP = 40

export default {
  watch: ['../../public/arxiv-data/manifest.json', '../../../data/journals/site.json', '../../../data/events/events.json', '../../../data/news/site.json'],
  load() {
    const built = Date.parse(process.env.SITE_BUILT_AT || new Date().toISOString())
    const radar = loadRadar()
    const papers = radar
      ? radar.papers.map(({ record }) => record).filter((r) => r.d)
        .sort((a, b) => b.d.localeCompare(a.d)).slice(0, RADAR_KEEP)
        .map(({ id, t, d, tl, te, fd, tt }) => ({ id, t, d, tl, te, fd: fd || [], tt: tt || [] }))
      : []
    const domains = (radar?.taxonomy?.finance_domains || []).map(({ id, zh, en }) => ({ id, zh, en }))
    const jp = journalPapers()
    const journals = (jp.sources || []).map(({ id, name, name_en, group, count }) => ({ id, name, en: name_en, group, count }))
    const articles = (jp.items || []).filter((i) => i.d).sort((a, b) => b.d.localeCompare(a.d)).slice(0, JOURNAL_KEEP)
      .map(({ p, d, s, t, tz, te, z, e }) => ({ p, d, s, t, tz, te, z, e }))
    const ev = loadEvents()
    const deadlines = ev.rows.length
      ? timeline(ev).filter((r) => r.status === 'official' && stageOf(r.kind) === 'deadline' && upcoming(r, built))
        .slice(0, DEADLINE_KEEP).map(({ id, kind, when, event }) => ({ id, kind, when: when.slice(0, 10), event: event.id }))
      : []
    const events = ev.rows.map(({ id, short, title, field, type }) => ({ id, short, zh: title?.[0] || short, en: title?.[1] || short, field, type }))
    // The latest stories per language, for the overview's optional news block (filtered there by the reader's categories).
    const news = Object.fromEntries(LOCALES.map((l) => [l.code, newsIndex(l.code).days.flatMap((day) => day.events).slice(0, NEWS_KEEP)
      .map(({ id, day, kind, kindName, text }) => ({ id, d: day, k: kind, kn: kindName, t: text }))]))
    return { built, latest: papers[0]?.d || '', papers, domains, journals, articles, deadlines, events, news }
  },
}
