import { withBase } from 'vitepress'
import { localizePath } from '../../../locales.mjs'
import { formatters } from '../../i18n/core.mjs'

// Every helper that shows text takes the page's language code last ('zh' by default);
// components pass useI18n().code.value.

export const REPOSITORY = 'https://github.com/Barca0412/Introduction-to-Quantitative-Finance'
// The date collection began is historical, not the date of the current snapshot.
export const COLLECTION_START = '2026-11-01'
export const DAY = 86_400_000
export const isoDate = (date) => new Date(date).toISOString().slice(0, 10)
export const atUTC = (date) => Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`)
export const monthDay = (date, withYear = false) => date ? `${withYear ? `${date.slice(0, 4)}/` : ''}${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : '—'
/** '11 月 26 日' / '26 Nov' (with the year: '2026 年 11 月 26 日' / '26 Nov 2026'). */
export const zhDate = (date, withYear = false, code = 'zh') => {
  if (!date) return '—'
  if (code === 'zh') return `${withYear ? `${date.slice(0, 4)} 年 ` : ''}${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`
  const f = formatters(code)
  return withYear ? f.date(date) : f.monthDay(date)
}
export const dateText = (date, code = 'zh', withYear = false) => zhDate(date, withYear, code)
export const dateRange = (from, until, code = 'zh') => {
  const withYear = Boolean(from && until && from.slice(0, 4) !== until.slice(0, 4))
  if (from === until) return zhDate(from, false, code)
  return code === 'zh' ? `${zhDate(from, withYear)}至 ${zhDate(until, withYear)}` : `${zhDate(from, withYear, code)} – ${zhDate(until, withYear, code)}`
}
export const weekStart = (date) => {
  const value = atUTC(date)
  return Number.isFinite(value) ? isoDate(value - ((new Date(value).getUTCDay() + 6) % 7) * DAY) : ''
}
export const weekday = (date, code = 'zh') => code === 'zh'
  ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(atUTC(date)).getUTCDay()]
  : formatters(code).weekday(date)
// `taxonomy` is loadTaxonomy(code): its names are already in the page's language.
export const label = (taxonomy, group, id, code = 'zh') => taxonomy?.[group]?.get(id) || id || (code === 'zh' ? '尚未分类' : 'Unclassified')
// Display abbreviations from the approved static design; IDs and full labels stay in taxonomy.json.
const SHORT = {
  'asset-pricing': '资产定价', trading: '交易执行', 'portfolio-risk': '组合风险', derivatives: '衍生品', 'credit-banking': '信用银行',
  'corporate-finance': '公司金融', 'fin-nlp': '文本舆情', 'crypto-defi': '加密资产', 'macro-policy': '宏观政策', 'insurance-household': '保险个人',
  'market-structure': '市场结构', general: '通用金融', forecasting: '预测', pricing: '定价', decision: '交易决策', 'signal-mining': '因子挖掘',
  understanding: '理解问答', 'risk-assessment': '风险评估', generation: '生成', simulation: '市场模拟', 'multi-task': '多任务',
  'llm-agent': '智能体', llm: '大模型', rl: '强化学习', 'deep-ts': '深度学习', graph: '图模型', generative: '生成模型', 'classic-ml': '传统机器学习', econometrics: '计量统计', other: '其他',
}
// The short Chinese names are for Chinese pages only; other languages use taxonomy's own
// names, which are short already (taxonomy.yaml label_en).
export const shortLabel = (taxonomy, group, id, code = 'zh') => (code === 'zh' && SHORT[id]) || label(taxonomy, group, id, code)
export const listUrl = (params = {}, paperId = '', code = 'zh') => {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== ''))
  return `${withBase(localizePath('/arxiv/papers', code))}${query.size ? `?${query}` : ''}${paperId ? `#paper=${encodeURIComponent(paperId)}` : ''}`
}
export const entityUrl = (kind, page, code = 'zh') => page ? `${withBase(localizePath(`/arxiv/${kind}`, code))}?id=${encodeURIComponent(page)}` : ''
export const rankNumbers = (items) => {
  let rank = 0
  return items.map((item, index) => {
    if (!index || items[index - 1].n !== item.n) rank = index + 1
    return rank
  })
}
const PERIOD_NAMES = {
  zh: { '30d': '近 30 天', '90d': '近 90 天', all: '全部', year: (y) => `${y} 年` },
  en: { '30d': 'Last 30 days', '90d': 'Last 90 days', all: 'All time', year: (y) => y },
}
export const periodOptions = (leaders, code = 'zh') => ['30d', '90d', ...Object.keys(leaders?.periods || {}).filter((key) => /^\d{4}$/.test(key)).sort().reverse(), 'all'].filter((key) => leaders?.periods?.[key]).map((key) => ({
  key,
  name: ((names) => (/^\d{4}$/.test(key) ? names.year(key) : names[key]))(PERIOD_NAMES[code] || PERIOD_NAMES.en),
}))
