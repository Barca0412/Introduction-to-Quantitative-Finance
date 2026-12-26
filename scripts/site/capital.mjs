// 资本：AI × 金融的融资与交易（/capital/）的数据文件：读入并校验 data/capital/capital.json 和汇率表 data/capital/fx.json。
// 交易可以关联一条站内资讯（news）；资讯数据（data/news/site.json）在服务器上生成、不在 git 里，
// 有资讯数据时核对这条资讯确实存在、在该语言有正文，没有就不显示「资讯报道」链接；没有资讯数据时一律不显示（同监管页）。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './lib.mjs'
import { LOCALES } from '../../docs/.vitepress/locales.mjs'
import { loadNews, NEWS_FILE } from './news_pages.mjs'
import { capital, currencies } from '../../docs/.vitepress/theme/components/capital/capital.mjs'

export const CAPITAL_FILE = join(ROOT, 'data', 'capital', 'capital.json')
export const FX_FILE = join(ROOT, 'data', 'capital', 'fx.json')
export const WORLD_FILE = join(ROOT, 'data', 'capital', 'world.json') // 世界地图底图，scripts/capital/world.mjs 生成

/** 汇率表：{ source, rates: { 'YYYY-MM': { CUR: 一单位值多少美元 } } }。格式不对就抛出。 */
export function loadFx(file = FX_FILE) {
  if (!existsSync(file)) return { source: null, rates: {} }
  const fx = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof fx.source !== 'string' || !fx.source.startsWith('https://')) throw new Error('fx.json needs an https source')
  for (const [month, row] of Object.entries(fx.rates || {})) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('fx.json: bad month ' + month)
    for (const [cur, rate] of Object.entries(row)) {
      if (!currencies.includes(cur) || cur === 'USD') throw new Error('fx.json: unknown currency ' + cur + ' in ' + month)
      if (!(Number.isFinite(rate) && rate > 0)) throw new Error('fx.json: bad rate for ' + cur + ' in ' + month)
    }
  }
  return fx
}

export function loadCapital(file = CAPITAL_FILE, newsFile = NEWS_FILE, fxFile = FX_FILE, worldFile = WORLD_FILE) {
  const fx = loadFx(fxFile)
  const world = existsSync(worldFile) ? JSON.parse(readFileSync(worldFile, 'utf8')) : null
  if (!existsSync(file)) return { checked: null, since: null, companies: [], deals: [], newsLinks: {}, fx, world }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const { deals } = capital(data) // 数据有错就让构建失败
  // 计入统计的外币交易要有当月汇率，否则合计会悄悄漏掉它
  for (const d of deals) {
    if (d.amount != null && d.currency !== 'USD' && !fx.rates?.[d.date.slice(0, 7)]?.[d.currency]) throw new Error(`capital ${d.id}: no ${d.currency} rate for ${d.date.slice(0, 7)} in fx.json`)
  }
  const news = existsSync(newsFile) ? loadNews(newsFile) : null
  // The same event key can come back in a later week (a new event): look a story up by week and key first.
  const events = news?.events || []
  const find = (ref) => events.find((e) => e.key === ref.key && e.week === ref.week) || events.find((e) => e.key === ref.key)
  const newsLinks = Object.fromEntries(LOCALES.map(({ code }) => [code, {}]))
  for (const d of data.deals) {
    if (!d.news) continue
    const story = find(d.news)
    if (!story) {
      if (news) console.warn(`[capital] ${d.id}: news story ${d.news.key} is not in the news data; link left out`)
      continue
    }
    if (story.week !== d.news.week || story.day !== d.news.day) throw new Error(`capital ${d.id}: news ${d.news.key} is in ${story.week} ${story.day}, not ${d.news.week} ${d.news.day}`)
    for (const { code } of LOCALES) if (code === 'zh' ? story.zh : story.en) newsLinks[code][d.id] = { week: story.week, day: story.day, key: story.key, id: story.id }
  }
  // 每个有交易的地区都要在地图上有落点
  if (world) for (const d of deals) if (!world.points[d.companyRow.region]) throw new Error(`capital ${d.id}: region ${d.companyRow.region} has no point in world.json; add it to scripts/capital/world.mjs`)
  return { ...data, newsLinks, fx, world }
}
