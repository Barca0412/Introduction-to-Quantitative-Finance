// 资本：AI × 金融的融资与交易（/capital/）的逻辑：校验 data/capital/capital.json，换算美元，
// 算季度走势、业务方向分布、活跃投资方和数字带。页面（CapitalPage.vue）、构建（scripts/site/capital.mjs）和测试共用。
//
// 数据约定（收录规则全文见 scripts/capital/rules.md）：
// - 只收 AI × 金融的交易：AI 原生金融公司的股权融资、并购、上市；金融机构收购或投资 AI 公司、设立 AI 专项基金。
//   通用大模型公司、算力和 AI 股票行情不收（留在每日资讯）。
// - company 指交易里那家 AI × 金融公司：融资方、被收购方、上市公司；专项基金指出资的金融机构。
// - 金额按公告原文填原币种的整数（不写「约」「超」之类；原文只给区间的不填），未披露就是 null。
//   valuation 只填原文明说的投后估值。授信和债务（type: debt）的金额照填，但不计入融资额。
// - investors 是原文点名的全部投资方，lead 是其中的领投方（原文写 led / co-led / 领投的）。
// - date 是公告日（官网或首发报道的日期），stage 是查核时的阶段：宣布、签约、完成。
// - level：公司本身、监管机构或交易所发的公告是 official；其余（媒体报道、数据库转述）是 media。
// - 日期只写到日；checked 是最近一次对照原文核对的日期。

export const tasks = {
  research: ['投研与信息分析', 'Research & analysis'],
  investment: ['量化与资产管理', 'Quant & asset management'],
  banking: ['银行与信贷', 'Banking & lending'],
  risk: ['风控、反欺诈与合规', 'Risk, fraud & compliance'],
  payment: ['支付与商务', 'Payments & commerce'],
  insurance: ['保险', 'Insurance'],
}
// 交易类型 → [中文, English, 是否计入融资额]
export const dealTypes = {
  equity: ['股权融资', 'Equity funding', true],
  acquisition: ['并购', 'Acquisition', true],
  ipo: ['上市', 'IPO', true],
  strategic: ['战略投资', 'Strategic investment', true],
  fund: ['AI 专项基金', 'AI fund', true],
  debt: ['债务与授信', 'Debt & credit facility', false],
}
export const stages = {
  announced: ['已宣布', 'Announced'],
  signed: ['已签约', 'Signed'],
  closed: ['已完成', 'Completed'],
}
export const levels = {
  official: ['官方公告', 'Official announcement'],
  media: ['媒体报道', 'Media report'],
}
export const regions = {
  US: ['美国', 'United States'],
  CN: ['中国内地', 'Chinese mainland'],
  HK: ['中国香港', 'Hong Kong SAR'],
  SG: ['新加坡', 'Singapore'],
  GB: ['英国', 'United Kingdom'],
  DE: ['德国', 'Germany'],
  FR: ['法国', 'France'],
  NL: ['荷兰', 'Netherlands'],
  SE: ['瑞典', 'Sweden'],
  CH: ['瑞士', 'Switzerland'],
  IE: ['爱尔兰', 'Ireland'],
  ES: ['西班牙', 'Spain'],
  IT: ['意大利', 'Italy'],
  IL: ['以色列', 'Israel'],
  AE: ['阿联酋', 'United Arab Emirates'],
  IN: ['印度', 'India'],
  JP: ['日本', 'Japan'],
  KR: ['韩国', 'South Korea'],
  AU: ['澳大利亚', 'Australia'],
  CA: ['加拿大', 'Canada'],
  BR: ['巴西', 'Brazil'],
  MX: ['墨西哥', 'Mexico'],
  NG: ['尼日利亚', 'Nigeria'],
  ID: ['印度尼西亚', 'Indonesia'],
  DK: ['丹麦', 'Denmark'],
  BE: ['比利时', 'Belgium'],
  PL: ['波兰', 'Poland'],
  PH: ['菲律宾', 'Philippines'],
  CO: ['哥伦比亚', 'Colombia'],
  SA: ['沙特阿拉伯', 'Saudi Arabia'],
  CZ: ['捷克', 'Czechia'],
  KE: ['肯尼亚', 'Kenya'],
  KZ: ['哈萨克斯坦', 'Kazakhstan'],
  CL: ['智利', 'Chile'],
  UZ: ['乌兹别克斯坦', 'Uzbekistan'],
  AR: ['阿根廷', 'Argentina'],
  ZA: ['南非', 'South Africa'],
  FI: ['芬兰', 'Finland'],
  MN: ['蒙古国', 'Mongolia'],
  PR: ['波多黎各', 'Puerto Rico'],
  PT: ['葡萄牙', 'Portugal'],
  EE: ['爱沙尼亚', 'Estonia'],
  AT: ['奥地利', 'Austria'],
  TR: ['土耳其', 'Türkiye'],
  NO: ['挪威', 'Norway'],
  GH: ['加纳', 'Ghana'],
  LT: ['立陶宛', 'Lithuania'],
  TN: ['突尼斯', 'Tunisia'],
  EG: ['埃及', 'Egypt'],
  ZM: ['赞比亚', 'Zambia'],
  GR: ['希腊', 'Greece'],
  UY: ['乌拉圭', 'Uruguay'],
  OM: ['阿曼', 'Oman'],
  BG: ['保加利亚', 'Bulgaria'],
  MD: ['摩尔多瓦', 'Moldova'],
  TW: ['中国台湾', 'Taiwan region'],
  VN: ['越南', 'Vietnam'],
  MY: ['马来西亚', 'Malaysia'],
  TH: ['泰国', 'Thailand'],
  PK: ['巴基斯坦', 'Pakistan'],
  PE: ['秘鲁', 'Peru'],
  NZ: ['新西兰', 'New Zealand'],
  LU: ['卢森堡', 'Luxembourg'],
  RO: ['罗马尼亚', 'Romania'],
  HU: ['匈牙利', 'Hungary'],
  UA: ['乌克兰', 'Ukraine'],
  QA: ['卡塔尔', 'Qatar'],
  BH: ['巴林', 'Bahrain'],
  MA: ['摩洛哥', 'Morocco'],
  KY: ['开曼群岛', 'Cayman Islands'],
  MO: ['中国澳门', 'Macao'],
}
// ISO 4217 币种。统计图换成美元要用 fx.json 里这个币种在公告当月的平均汇率。
export const currencies = ['USD', 'EUR', 'GBP', 'CNY', 'HKD', 'SGD', 'JPY', 'KRW', 'INR', 'AUD', 'CAD', 'CHF', 'SEK', 'ILS', 'AED', 'BRL', 'MXN', 'IDR', 'ZAR', 'NOK', 'DKK', 'PLN', 'CZK', 'TRY', 'PHP', 'NZD']

export const counted = (type) => dealTypes[type][2]

const format = (time) => new Date(time).toISOString().slice(0, 10)
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && format(Date.parse(s)) === s
const isUrl = (s) => typeof s === 'string' && /^https:\/\/[^\s]+$/.test(s)
const isPair = (x) => Array.isArray(x) && x.length === 2 && x.every((s) => typeof s === 'string' && s.trim())
const isName = (s) => typeof s === 'string' && s.trim() && s === s.trim()
const DAY = 86400000
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY)

/** 校验数据，返回 { companies: Map, deals }：交易按日期从新到旧，每笔带上公司。数据有错就抛出，让构建失败。 */
export function capital(input) {
  if (!input || !Array.isArray(input.companies) || !Array.isArray(input.deals)) throw new Error('capital.json needs companies and deals')
  if (!isDate(input.checked)) throw new Error('capital.json needs a checked date')
  if (!isDate(input.since)) throw new Error('capital.json needs a since date')
  const companies = new Map()
  for (const c of input.companies) {
    const where = 'company ' + (c.id || '?')
    if (!/^[a-z0-9][a-z0-9-]*$/.test(c.id || '')) throw new Error('Invalid company id ' + c.id)
    if (companies.has(c.id)) throw new Error('Duplicate company id ' + c.id)
    if (!isPair(c.name) || !isPair(c.summary)) throw new Error(where + ': name and summary need both languages')
    if (!regions[c.region]) throw new Error(where + ': unknown region ' + c.region)
    if (!tasks[c.task]) throw new Error(where + ': unknown task ' + c.task)
    if (c.site != null && !isUrl(c.site)) throw new Error(where + ': site must be https')
    companies.set(c.id, c)
  }
  const ids = new Set()
  const sources = new Set()
  const deals = input.deals.map((d) => {
    const where = 'deal ' + (d.id || '?')
    if (!/^[a-z0-9][a-z0-9-]*$/.test(d.id || '')) throw new Error('Invalid deal id ' + d.id)
    if (ids.has(d.id)) throw new Error('Duplicate deal id ' + d.id)
    ids.add(d.id)
    const company = companies.get(d.company)
    if (!company) throw new Error(where + ': unknown company ' + d.company)
    if (!dealTypes[d.type]) throw new Error(where + ': unknown type ' + d.type)
    if (!stages[d.stage]) throw new Error(where + ': unknown stage ' + d.stage)
    if (!levels[d.level]) throw new Error(where + ': unknown level ' + d.level)
    if (!isDate(d.date)) throw new Error(where + ': invalid date ' + d.date)
    if (d.date < input.since || d.date > input.checked) throw new Error(where + ': date outside ' + input.since + '..' + input.checked)
    if (d.round != null && !isName(d.round)) throw new Error(where + ': empty round')
    for (const k of ['amount', 'valuation']) {
      if (d[k] == null) continue
      if (!Number.isSafeInteger(d[k]) || d[k] <= 0) throw new Error(where + ': ' + k + ' must be a positive whole number')
    }
    if ((d.amount != null || d.valuation != null) && !currencies.includes(d.currency)) throw new Error(where + ': amount needs a known currency')
    if (d.amount == null && d.valuation == null && d.currency != null) throw new Error(where + ': currency without an amount')
    if (d.valuation != null && d.amount != null && d.valuation < d.amount) throw new Error(where + ': valuation below the amount raised')
    if (d.valuation != null && !['equity', 'strategic', 'ipo'].includes(d.type)) throw new Error(where + ': valuation only for equity, strategic or IPO')
    const people = d.investors ?? []
    if (!Array.isArray(people) || !people.every(isName)) throw new Error(where + ': investors must be a list of names')
    if (new Set(people).size !== people.length) throw new Error(where + ': investor listed twice')
    const lead = d.lead ?? []
    if (!Array.isArray(lead) || !lead.every((n) => people.includes(n))) throw new Error(where + ': lead investors must also be in investors')
    if ((people.length || lead.length) && !['equity', 'strategic', 'debt'].includes(d.type)) throw new Error(where + ': investors only for equity, strategic or debt')
    if (d.acquirer != null && !isName(d.acquirer)) throw new Error(where + ': empty acquirer')
    if (d.type === 'acquisition' && !d.acquirer) throw new Error(where + ': acquisition needs the acquirer')
    if (d.type !== 'acquisition' && d.acquirer != null) throw new Error(where + ': acquirer only for acquisitions')
    if (!isUrl(d.source)) throw new Error(where + ': source must be https')
    const key = d.company + '|' + d.source + '|' + d.type
    if (sources.has(key)) throw new Error(where + ': same company, source and type as another deal')
    sources.add(key)
    if (!isDate(d.checked) || d.checked > input.checked) throw new Error(where + ': invalid check date')
    if (d.news != null && !(typeof d.news.key === 'string' && /^\d{4}-w\d{2}$/.test(d.news.week || '') && isDate(d.news.day)))
      throw new Error(where + ': news needs key, week and day')
    if (d.note != null && !isPair(d.note)) throw new Error(where + ': note needs both languages')
    return { ...d, investors: people, lead, companyRow: company }
  })
  // 同一家公司 30 天内两笔同类型交易，多半是同一件事的两份报道：要么合并，要么在 note 里写明为什么是两笔
  const byCompany = new Map()
  for (const d of [...deals].sort((a, b) => a.date.localeCompare(b.date))) {
    const prev = byCompany.get(d.company + '|' + d.type)
    if (prev && daysBetween(prev.date, d.date) <= 30 && !d.note && !prev.note) throw new Error('deal ' + d.id + ': likely the same event as ' + prev.id + ' (within 30 days); merge them or add a note')
    byCompany.set(d.company + '|' + d.type, d)
  }
  return { companies, deals: deals.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)) }
}

/** 换成美元：fx = { 'YYYY-MM': { CUR: 一单位该币种值多少美元 } }。没有金额或缺这个月的汇率就返回 null。 */
export function usd(amount, currency, date, fx) {
  if (amount == null) return null
  if (currency === 'USD') return amount
  const rate = fx?.[date.slice(0, 7)]?.[currency]
  return Number.isFinite(rate) ? Math.round(amount * rate) : null
}

/** 计入融资额的交易里，有金额、能换成美元的部分：{ total, known, count }。known 是有金额的笔数。 */
export function sum(deals, fx) {
  let total = 0
  let known = 0
  let count = 0
  for (const d of deals) {
    if (!counted(d.type)) continue
    count++
    const v = usd(d.amount, d.currency, d.date, fx)
    if (v == null) continue
    total += v
    known++
  }
  return { total, known, count }
}

export const quarterOf = (date) => `${date.slice(0, 4)}-Q${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}`

/** 季度走势：从 since 所在季度到 last 所在季度，每季按交易类型数笔数，并算已披露金额（美元）。 */
export function quarters(deals, fx, since, last) {
  const out = []
  let y = Number(since.slice(0, 4))
  let q = Math.floor((Number(since.slice(5, 7)) - 1) / 3) + 1
  const end = quarterOf(last)
  for (;;) {
    const id = `${y}-Q${q}`
    const own = deals.filter((d) => quarterOf(d.date) === id)
    const byType = Object.fromEntries(Object.keys(dealTypes).map((t) => [t, own.filter((d) => d.type === t).length]))
    out.push({ id, count: own.length, byType, ...sum(own, fx) })
    if (id === end) break
    q++
    if (q === 5) { q = 1; y++ }
  }
  return out
}

/** 业务方向分布：按 tasks 的顺序，每个方向的笔数和已披露金额。 */
export function byTask(deals, fx) {
  return Object.keys(tasks).map((task) => {
    const own = deals.filter((d) => d.companyRow.task === task)
    return { task, count: own.length, ...sum(own, fx) }
  })
}

/** 活跃投资方：股权融资、战略投资里出现的投资方，按参与笔数从多到少，再按领投笔数、名字。
 *  每人带上投过的公司（不重复）。名字照原文写法比较，同一家机构的不同写法要在数据里统一。 */
export function investors(deals, limit = 20) {
  const out = new Map()
  for (const d of deals) {
    if (d.type !== 'equity' && d.type !== 'strategic') continue
    for (const name of d.investors) {
      if (!out.has(name)) out.set(name, { name, count: 0, lead: 0, companies: [] })
      const row = out.get(name)
      row.count++
      if (d.lead.includes(name)) row.lead++
      if (!row.companies.includes(d.company)) row.companies.push(d.company)
    }
  }
  return [...out.values()].sort((a, b) => b.count - a.count || b.lead - a.lead || a.name.localeCompare(b.name)).slice(0, limit)
}

/** 数字带：截至 today 的近 12 个月笔数、已披露金额和其中最大的一笔（按美元）。 */
export function lastYear(deals, fx, today) {
  const from = new Date(Date.parse(today) - 365 * DAY).toISOString().slice(0, 10)
  const own = deals.filter((d) => d.date > from && d.date <= today)
  let top = null
  for (const d of own) {
    if (!counted(d.type)) continue
    const v = usd(d.amount, d.currency, d.date, fx)
    if (v != null && (!top || v > top.usd)) top = { deal: d, usd: v }
  }
  return { from, count: own.length, ...sum(own, fx), top }
}

/** 地区筛选只列交易最多的 n 个地区（中国内地、中国香港总列出），其余合成「其他」（编号 other）。 */
export function mainRegions(deals, n = 15, keep = ['CN', 'HK']) {
  const count = new Map()
  for (const d of deals) count.set(d.companyRow.region, (count.get(d.companyRow.region) || 0) + 1)
  const top = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([r]) => r)
  return new Set([...top, ...keep.filter((r) => count.has(r))])
}

/** 列表筛选：方向、类型、地区、年份，空的不限。地区为 other 时取 main 以外的地区。 */
export function filterDeals(deals, f = {}, main = null) {
  const inRegion = (r) => (f.region === 'other' ? Boolean(main) && !main.has(r) : r === f.region)
  return deals.filter((d) => (!f.task || d.companyRow.task === f.task) &&
    (!f.type || d.type === f.type) &&
    (!f.region || inRegion(d.companyRow.region)) &&
    (!f.year || d.date.startsWith(f.year)))
}
