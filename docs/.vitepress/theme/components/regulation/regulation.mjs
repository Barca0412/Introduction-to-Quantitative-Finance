// 监管原文与时间线（/regulation/）的逻辑：校验 data/regulation/regulation.json，把文件按议题串成时间线，
// 列出接下来要到的意见截止日和生效日。页面（RegulationPage.vue）、构建（scripts/site/regulation.mjs）和测试共用。
//
// 数据约定：
// - 每份文件只收监管机构、政府部门、交易所、行业自律组织或国际标准制定机构自己发布的原文，source 指向它的官网。
// - chain 把同一件事的几份文件串起来（例如征求意见稿 → 正式指引 → 生效）；同一条线只属于一个地区。
// - type 决定约束力：法律和规章有约束力；指引、通函、行业标准是监管预期；征求意见稿、报告、讲话等只作参考。
// - 日期都按官网写的日期填，只写到日；date 是发布日，effective 是生效日，comment_until 是征求意见截止日。
// - milestones 是分阶段适用的日期（例如欧盟《人工智能法》），每项 { date, note: [中文, English] }。

export const regions = {
  CN: ['中国内地', 'Chinese mainland'],
  US: ['美国', 'United States'],
  EU: ['欧盟', 'European Union'],
  UK: ['英国', 'United Kingdom'],
  HK: ['中国香港', 'Hong Kong SAR'],
  SG: ['新加坡', 'Singapore'],
  IN: ['印度', 'India'],
  JP: ['日本', 'Japan'],
  KR: ['韩国', 'South Korea'],
  CA: ['加拿大', 'Canada'],
  INTL: ['国际组织', 'International bodies'],
}
export const topics = {
  governance: ['治理与模型风险', 'Governance and model risk'],
  genai: ['生成式 AI 与大模型', 'Generative AI and LLMs'],
  trading: ['算法与程序化交易', 'Algorithmic trading'],
  consumer: ['消费者保护与信息披露', 'Consumer protection and disclosure'],
  stability: ['金融稳定', 'Financial stability'],
  sandbox: ['沙盒与试点', 'Sandboxes and pilots'],
  data: ['网络安全与数据', 'Cyber security and data'],
}
export const bindings = {
  binding: ['有约束力', 'Binding'],
  expectation: ['监管预期', 'Supervisory expectation'],
  reference: ['参考', 'For reference'],
}
// 文件类型 → [中文, English, 约束力]
export const types = {
  law: ['法律', 'Law', 'binding'],
  rule: ['规章与规则', 'Rule', 'binding'],
  guidance: ['指引', 'Guidance', 'expectation'],
  standard: ['行业标准', 'Industry standard', 'expectation'],
  circular: ['通函', 'Circular', 'expectation'],
  consultation: ['征求意见稿', 'Consultation', 'reference'],
  proposal: ['拟议规则', 'Proposed rule', 'reference'],
  rfi: ['信息征询', 'Request for information', 'reference'],
  report: ['报告', 'Report', 'reference'],
  pilot: ['沙盒与试点', 'Sandbox or pilot', 'reference'],
  statement: ['声明', 'Statement', 'reference'],
  speech: ['讲话（不具约束力）', 'Speech (non-binding)', 'reference'],
}
export const statuses = {
  consultation: ['征求意见中', 'Open for comment'],
  published: ['已发布', 'Published'],
  in_force: ['已生效', 'In force'],
  withdrawn: ['已撤回', 'Withdrawn'],
  superseded: ['已被替代', 'Superseded'],
}
export const moments = { comment: ['意见截止', 'Comments close'], effective: ['生效', 'Takes effect'], milestone: ['分阶段适用', 'Phase applies'] }
export const langs = { zh: ['中文', 'Chinese'], en: ['英文', 'English'], ja: ['日文', 'Japanese'], ko: ['韩文', 'Korean'] }

export const bindingOf = (type) => types[type][2]

const DAY = 86400000
const format = (time) => new Date(time).toISOString().slice(0, 10)
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && format(Date.parse(s)) === s
const isUrl = (s) => typeof s === 'string' && /^https:\/\/[^\s]+$/.test(s)
const isPair = (x) => Array.isArray(x) && x.length === 2 && x.every((s) => typeof s === 'string' && s.trim())
export const addDays = (date, n) => format(Date.parse(date + 'T00:00:00Z') + n * DAY)
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY)

/** 校验数据，返回按发布日排好的文件（每份带上所属议题线）。数据有错就抛出，让构建失败。 */
export function documents(input) {
  if (!input || !Array.isArray(input.rows)) throw new Error('regulation.json needs rows')
  if (!isDate(input.checked)) throw new Error('regulation.json needs a checked date')
  const issuers = input.issuers || {}
  const chains = input.chains || {}
  for (const [id, x] of Object.entries(issuers)) if (!isPair(x)) throw new Error('Issuer needs a name pair: ' + id)
  for (const [id, c] of Object.entries(chains)) {
    if (!isPair(c.title)) throw new Error('Chain needs a title pair: ' + id)
    if (!topics[c.topic]) throw new Error('Unknown topic for chain ' + id)
  }
  const ids = new Set()
  const regionOf = new Map()
  const rows = input.rows.map((r) => {
    const where = 'regulation ' + (r.id || '?')
    if (!/^[a-z0-9][a-z0-9-]*$/.test(r.id || '')) throw new Error('Invalid id ' + r.id)
    if (ids.has(r.id)) throw new Error('Duplicate id ' + r.id)
    ids.add(r.id)
    if (!chains[r.chain]) throw new Error(where + ': unknown chain ' + r.chain)
    if (!regions[r.region]) throw new Error(where + ': unknown region ' + r.region)
    if (regionOf.has(r.chain) && regionOf.get(r.chain) !== r.region) throw new Error(where + ': chain ' + r.chain + ' spans two regions')
    regionOf.set(r.chain, r.region)
    if (!issuers[r.issuer]) throw new Error(where + ': unknown issuer ' + r.issuer)
    if (!types[r.type]) throw new Error(where + ': unknown type ' + r.type)
    if (!statuses[r.status]) throw new Error(where + ': unknown status ' + r.status)
    if (!langs[r.lang]) throw new Error(where + ': unknown language ' + r.lang)
    if (!isDate(r.date)) throw new Error(where + ': invalid date ' + r.date)
    for (const k of ['effective', 'comment_until']) {
      if (r[k] == null) continue
      if (!isDate(r[k])) throw new Error(where + ': invalid ' + k + ' ' + r[k])
      if (r[k] < r.date) throw new Error(where + ': ' + k + ' is before the publication date')
    }
    if (r.milestones != null) {
      if (!Array.isArray(r.milestones) || !r.milestones.length) throw new Error(where + ': milestones must be a non-empty list')
      for (const m of r.milestones) {
        if (!isDate(m?.date) || m.date < r.date) throw new Error(where + ': invalid milestone date ' + m?.date)
        if (!isPair(m.note)) throw new Error(where + ': milestone needs a note in both languages')
      }
      if (r.milestones.some((m, i) => i && m.date < r.milestones[i - 1].date)) throw new Error(where + ': milestones out of order')
    }
    if (r.status === 'in_force' && (!r.effective || r.effective > r.checked)) throw new Error(where + ': in force needs an effective date on or before the check date')
    if (!isPair(r.title) || !isPair(r.summary)) throw new Error(where + ': title and summary need both languages')
    if (r.note != null && !isPair(r.note)) throw new Error(where + ': note needs both languages')
    if (r.ref != null && (typeof r.ref !== 'string' || !r.ref.trim())) throw new Error(where + ': empty ref')
    if (!isUrl(r.source)) throw new Error(where + ': source must be https')
    if (!isDate(r.checked) || r.checked > input.checked) throw new Error(where + ': invalid check date')
    if (r.news != null && !(typeof r.news.key === 'string' && /^\d{4}-w\d{2}$/.test(r.news.week || '') && isDate(r.news.day)))
      throw new Error(where + ': news needs key, week and day')
    return { ...r, binding: bindingOf(r.type), topic: chains[r.chain].topic, chainTitle: chains[r.chain].title, issuerName: issuers[r.issuer] }
  })
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
}

/** 把文件按议题线分组：线内按发布日从早到晚，线与线之间按最新一份的发布日从新到旧。
 *  mixedIssuers：同一条线里有不止一个发布机构（这时页面才在每份文件下写机构名）。 */
export function chainsOf(rows) {
  const out = new Map()
  for (const r of rows) {
    if (!out.has(r.chain)) out.set(r.chain, { id: r.chain, region: r.region, topic: r.topic, title: r.chainTitle, docs: [] })
    out.get(r.chain).docs.push(r)
  }
  return [...out.values()]
    .map((c) => ({ ...c, latest: c.docs.at(-1).date, mixedIssuers: new Set(c.docs.map((r) => r.issuer)).size > 1 }))
    .sort((a, b) => b.latest.localeCompare(a.latest) || a.id.localeCompare(b.id))
}

const regionRank = Object.fromEntries(Object.keys(regions).map((k, i) => [k, i]))
/** 按议题分节：议题按 topics 的顺序，节内的线按地区顺序（同一地区按最新一份从新到旧）。没有文件的议题不出现。 */
export function byTopic(rows) {
  const chains = chainsOf(rows)
  return Object.keys(topics)
    .map((topic) => {
      const own = chains.filter((c) => c.topic === topic)
        .sort((a, b) => regionRank[a.region] - regionRank[b.region] || b.latest.localeCompare(a.latest) || a.id.localeCompare(b.id))
      return { topic, chains: own, docs: own.reduce((n, c) => n + c.docs.length, 0) }
    })
    .filter((g) => g.chains.length)
}

/** 今天（含）起 days 天内的意见截止日、生效日和分阶段适用日，按日期排。已撤回或被替代的文件不算。 */
export function ahead(rows, today, days = 365) {
  const last = addDays(today, days)
  const out = []
  for (const r of rows) {
    if (r.status === 'withdrawn' || r.status === 'superseded') continue
    if (r.comment_until && r.comment_until >= today && r.comment_until <= last) out.push({ r, kind: 'comment', date: r.comment_until })
    if (r.effective && r.effective >= today && r.effective <= last) out.push({ r, kind: 'effective', date: r.effective })
    for (const m of r.milestones || []) if (m.date >= today && m.date <= last) out.push({ r, kind: 'milestone', date: m.date, note: m.note })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.r.id.localeCompare(b.r.id) || a.kind.localeCompare(b.kind))
}

/** 页面上显示的状态：生效日还没到的写「将于 … 生效」，其余照数据。 */
export function stateOf(r, today) {
  if (r.effective && r.effective > today && r.status !== 'withdrawn' && r.status !== 'superseded' && r.status !== 'consultation') return 'pending'
  if (r.status === 'consultation' && r.comment_until && r.comment_until < today) return 'closed'
  return r.status
}
