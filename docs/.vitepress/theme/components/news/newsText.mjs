// The news pages' switches and titles, shared by the pages, config.ts and the build
// scripts (no vitepress imports).

// Live (2026-12-05, the user's call): the news pages are in the header, the sitemap and
// llms.txt, and IndexNow is told about them. Set to false to take them back to a trial run:
// still built and reachable, but out of the header, the sitemap and llms.txt, and noindex.
export const NEWS_LIVE = true
// The English pages stay noindex until their summaries have been checked for a while,
// even when NEWS_LIVE is true.
export const NEWS_EN_INDEXED = false
/** Whether the news pages of language `code` are offered to search engines. */
export const newsIndexed = (code) => NEWS_LIVE && (code === 'zh' || NEWS_EN_INDEXED)

export const NEWS_KINDS = ['regulation', 'institution', 'product', 'capital', 'research']
export const KIND_NAMES = {
  zh: { regulation: '监管与央行', institution: '金融机构落地', product: 'AI 公司与金融产品', capital: '融资与资本市场', research: '研究与报告' },
  en: { regulation: 'Regulators & Central Banks', institution: 'Financial Firms Adopting AI', product: 'AI Companies & Finance Products', capital: 'Funding & Markets', research: 'Reports & Research' },
}
export const kindName = (code, kind) => (KIND_NAMES[code] || KIND_NAMES.en)[kind] || kind

// Source groups (scripts/news/sources.yaml), in the order the page lists them.
export const NEWS_GROUPS = ['regulator', 'institution', 'quant', 'ai', 'news_cn', 'news_global']
export const GROUP_NAMES = {
  zh: { regulator: '监管、央行与国际组织', institution: '金融机构', quant: '量化机构与量化媒体', ai: 'AI 公司与云厂商', news_cn: '国内财经与金融科技媒体', news_global: '海外媒体' },
  en: { regulator: 'Regulators, Central Banks & Standard Setters', institution: 'Financial Firms', quant: 'Quant Firms & Quant Media', ai: 'AI Companies & Cloud Providers', news_cn: 'Chinese Financial & Fintech Press', news_global: 'International Press' },
}
export const groupName = (code, group) => (GROUP_NAMES[code] || GROUP_NAMES.en)[group] || group
/** '一'…'日' / 'Mon'…'Sun' for an ISO date. */
export const weekdayShort = (code, iso) => {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay()
  return code === 'zh' ? '日一二三四五六'[d] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]
}

const prefix = (code) => (code === 'zh' ? '' : `/${code}`)
export const newsPath = (code) => `${prefix(code)}/news/`
export const newsWeekPath = (code, id) => `${prefix(code)}/news/${id}/`
export const newsFeedPath = (code) => `${prefix(code)}/news/feed.xml`
export const newsItemPath = (code, id) => `${prefix(code)}/news/item/${id}/`

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const md = (iso) => ({ y: iso.slice(0, 4), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) })
/** '2026 年 11 月 30 日至 12 月 6 日' / 'Nov 30 – Dec 6, 2026' */
export function newsRange(code, { from, to }) {
  const a = md(from), b = md(to)
  if (code === 'zh') return `${a.y} 年 ${a.m} 月 ${a.d} 日至${a.y !== b.y ? ` ${b.y} 年` : ''} ${b.m} 月 ${b.d} 日`
  const name = (p) => `${MONTHS[p.m - 1]} ${p.d}`
  if (a.y !== b.y) return `${name(a)}, ${a.y} – ${name(b)}, ${b.y}`
  return a.m === b.m ? `${name(a)} – ${b.d}, ${b.y}` : `${name(a)} – ${name(b)}, ${b.y}`
}
/** '12/4' / 'Dec 4' */
export const newsShortDay = (code, iso) => (code === 'zh' ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`)
/** One day: '12 月 4 日 周五' / 'Fri, Dec 4' */
export function newsDay(code, iso) {
  const p = md(iso)
  const weekday = new Date(`${iso}T00:00:00Z`).getUTCDay()
  return code === 'zh' ? `${p.m} 月 ${p.d} 日 周${'日一二三四五六'[weekday]}` : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekday]}, ${MONTHS[p.m - 1]} ${p.d}`
}

/**
 * ISO year and week number of a news week, from its Monday (`from`): { year: 2026, no: 50 }.
 * Issues are named by week ('第 50 周'), the same number as the page address /news/2026-w50/,
 * so the WeChat edition and the site name an issue the same way and no count has to be kept.
 */
export function newsWeekNo(w) {
  const thursday = new Date(`${w.from}T00:00:00Z`)
  thursday.setUTCDate(thursday.getUTCDate() + 3)
  const year = thursday.getUTCFullYear()
  return { year, no: 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / 604800000) }
}
/** '第 50 周' / 'Week 50' */
export const newsWeekName = (code, w) => (code === 'zh' ? `第 ${newsWeekNo(w).no} 周` : `Week ${newsWeekNo(w).no}`)

/** Title of one weekly issue, worded the way people search for it. */
export const newsWeekTitle = (code, w) => (code === 'zh'
  ? `AI × 金融资讯周报 ${newsWeekName(code, w)}（${newsRange(code, w)}）`
  : `AI in Finance News Weekly, ${newsWeekName(code, w)} (${newsRange(code, w)})`)

/** Search description of one weekly issue: how many events, from how many items and sources. */
export function newsWeekDescription(code, w) {
  if (code === 'zh') {
    return `${newsWeekName(code, w)}：${w.current ? '本周到目前为止' : '这一周'}从 ${w.sources} 个信源收集 ${w.collected} 篇报道，收录与 AI × 金融相关的 ${w.events} 个事件，分监管与央行、金融机构落地、AI 公司与金融产品、融资与资本市场、研究与报告，每个事件附原文链接。`
  }
  return `${newsWeekName(code, w)}: ${w.events} AI-in-finance ${w.events === 1 ? 'story' : 'stories'}${w.current ? ' so far' : ''} from ${w.collected} news items in ${w.sources} sources: regulators, financial firms, AI companies, funding and research, each with a one-line summary and links to the original reports.`
}
