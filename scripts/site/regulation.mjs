// 监管原文与时间线的数据文件：读入并校验 data/regulation/regulation.json。
// 文件可以关联一条站内资讯（news）；资讯数据（data/news/site.json）在服务器上生成、不在 git 里，
// 有资讯数据时核对这条资讯确实存在、在该语言有正文，没有就不显示「站内报道」链接；没有资讯数据时一律不显示。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './lib.mjs'
import { LOCALES } from '../../docs/.vitepress/locales.mjs'
import { loadNews, NEWS_FILE } from './news_pages.mjs'
import { documents } from '../../docs/.vitepress/theme/components/regulation/regulation.mjs'

export const REGULATION_FILE = join(ROOT, 'data', 'regulation', 'regulation.json')

export function loadRegulation(file = REGULATION_FILE, newsFile = NEWS_FILE) {
  if (!existsSync(file)) return { checked: null, issuers: {}, chains: {}, rows: [], newsLinks: {} }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  documents(data) // 数据有错就让构建失败
  const news = existsSync(newsFile) ? loadNews(newsFile) : null
  // The same event key can come back in a later week (a new event): look a story up by week and key first.
  const events = news?.events || []
  const find = (ref) => events.find((e) => e.key === ref.key && e.week === ref.week) || events.find((e) => e.key === ref.key)
  // newsLinks[语言][文件 id] = 资讯所在的周和日期；只有资讯真的在那一周、那种语言里有正文才给链接
  const newsLinks = Object.fromEntries(LOCALES.map(({ code }) => [code, {}]))
  for (const r of data.rows) {
    if (!r.news) continue
    const story = find(r.news)
    if (!story) {
      if (news) console.warn(`[regulation] ${r.id}: news story ${r.news.key} is not in the news data; link left out`)
      continue
    }
    if (story.week !== r.news.week || story.day !== r.news.day) throw new Error(`regulation ${r.id}: news ${r.news.key} is in ${story.week} ${story.day}, not ${r.news.week} ${r.news.day}`)
    for (const { code } of LOCALES) if (code === 'zh' ? story.zh : story.en) newsLinks[code][r.id] = { week: story.week, day: story.day, key: story.key, id: story.id }
  }
  return { ...data, newsLinks }
}

// ---- 单篇页（/regulation/<id>/，12-28 用户要求）------------------------------------------------------
// 每份文件一页：基本信息、关键日期、适用对象、主要内容、对金融机构的要求、同一条线的前后文件、站内报道、原文链接。
// 要点来自 data/regulation/details.json（逐份读过官网原文后写的；read=false 的只显示基本信息和一句摘要）。
export const DETAILS_FILE = join(ROOT, 'data', 'regulation', 'details.json')
const isPairList = (x) => Array.isArray(x) && x.every((p) => Array.isArray(p) && p.length === 2 && p.every((s) => typeof s === 'string' && s.trim()))

export function loadDetails(file = DETAILS_FILE) {
  if (!existsSync(file)) return {}
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  for (const [id, d] of Object.entries(raw)) {
    const where = `regulation details ${id}`
    if (typeof d.read !== 'boolean') throw new Error(`${where}: read must be true or false`)
    if (!d.read) continue
    if (!(Array.isArray(d.scope) && d.scope.length === 2)) throw new Error(`${where}: scope needs both languages`)
    if (!isPairList(d.points) || d.points.length < 2) throw new Error(`${where}: points need at least two pairs`)
    if (!isPairList(d.finance)) throw new Error(`${where}: finance must be pairs`)
    if (!Array.isArray(d.dates) || d.dates.some((x) => !/^\d{4}-\d{2}-\d{2}$/.test(x[0]) || !x[1] || !x[2])) throw new Error(`${where}: bad dates`)
  }
  return raw
}

/** 单篇页的路由：每种语言一份，params.regDoc 是页面要的全部内容。 */
export function regulationRoutes(code, file = REGULATION_FILE, detailsFile = DETAILS_FILE, newsFile = NEWS_FILE) {
  const data = loadRegulation(file, newsFile)
  const rows = documents(data)
  const details = loadDetails(detailsFile)
  const pick = (pair) => (Array.isArray(pair) ? pair[code === 'zh' ? 0 : 1] : pair)
  const byChain = new Map()
  for (const r of rows) { if (!byChain.has(r.chain)) byChain.set(r.chain, []); byChain.get(r.chain).push(r) }
  return rows.map((r) => {
    const d = details[r.id]
    const read = Boolean(d?.read)
    const chain = byChain.get(r.chain).map((x) => ({ id: x.id, date: x.date, type: x.type, title: pick(x.title), current: x.id === r.id }))
    const regDoc = {
      id: r.id, region: r.region, issuer: pick(r.issuerName), type: r.type, binding: r.binding, status: r.status, topic: r.topic,
      date: r.date, effective: r.effective || null, comment_until: r.comment_until || null, ref: r.ref || null, lang: r.lang,
      title: pick(r.title), other: code === 'zh' ? r.title[1] : '', summary: pick(r.summary), note: r.note ? pick(r.note) : null,
      milestones: (r.milestones || []).map((m) => ({ date: m.date, note: pick(m.note) })),
      source: r.source, checked: r.checked, chainTitle: pick(r.chainTitle), chain,
      news: data.newsLinks?.[code]?.[r.id] || null,
      read,
      scope: read ? pick(d.scope) : '',
      points: read ? d.points.map(pick) : [],
      finance: read ? d.finance.map(pick) : [],
      dates: read ? d.dates.map((x) => ({ date: x[0], note: code === 'zh' ? x[1] : x[2] })) : [],
    }
    const description = read ? `${regDoc.summary} ${regDoc.points.slice(0, 2).join(code === 'zh' ? '' : ' ')}` : regDoc.summary
    return { params: { id: r.id, regDoc, description: description.slice(0, code === 'zh' ? 150 : 300) } }
  })
}
