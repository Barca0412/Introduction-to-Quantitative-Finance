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
