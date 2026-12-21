// README 里的三张图：顶部横幅、论文雷达快照卡、雷达流程图，每种 README 语言各一份。
// update_readme.mjs 每天用 data/stats.json 重画：中文写到 .github/assets/，其他语言写到 .github/assets/<code>/。
// 每种语言的文字都在下面的 STRINGS 里；加一种语言就加一项，缺的语言退回英文。
// 配色取自网站 docs/.vitepress/theme/tokens.css：墨绿底、浅色字、黄色只用在数据和小圆点上；
// 不用渐变和阴影，图形小圆角。墨绿底在 GitHub 浅色、深色模式下都能看，所以每张图只出一份。
// SVG 作为 <img> 显示时加载不了网页字体，字体栈退回系统字体，中文照常显示。

export const C = {
  bg: '#0d2a1c',
  tile: '#123526',
  track: '#1c3d2e',
  rule: '#2a4a3c',
  fg: '#f7f7f7',
  muted: '#a7b6ad',
  accent: '#f6e016',
}
export const FONT = "Jost, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', 'Microsoft YaHei', sans-serif"
const WEEKDAY_ZH = '日一二三四五六'

export const SITE_URL = 'https://quant.hfthnu.com/'

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
}

export function fmt(n) {
  return Number.isFinite(Number(n)) ? Number(n).toLocaleString('en-US') : '—'
}

function ymd(isoDate) {
  const [y, m, d] = String(isoDate ?? '').slice(0, 10).split('-').map(Number)
  return y && m && d ? { y, m, d, wday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() } : null
}

// "2026-11-26" -> "Thu 26 Nov"; plain calendar dates, no time zone involved.
export function enDay(isoDate) {
  const p = ymd(isoDate)
  return p ? `${'Sun Mon Tue Wed Thu Fri Sat'.split(' ')[p.wday]} ${p.d} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[p.m - 1]}` : ''
}

// "2026-11-26" -> { md: "11 月 26 日", wd: "周四" }; plain calendar dates, no time zone involved.
export function zhDay(isoDate) {
  const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return { md: '', wd: '' }
  return { md: `${m} 月 ${d} 日`, wd: `周${WEEKDAY_ZH[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}` }
}

function text(x, y, body, { size = 16, fill = C.fg, weight = 400, anchor = 'start', spacing = 0 } = {}) {
  const ls = spacing ? ` letter-spacing="${spacing}"` : ''
  return `<text x="${x}" y="${y}" fill="${fill}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}"${ls}>${body}</text>`
}

function frame(width, height, title, desc, body) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="t d">`,
    `<title id="t">${esc(title)}</title>`,
    `<desc id="d">${esc(desc)}</desc>`,
    `<rect width="${width}" height="${height}" rx="16" fill="${C.bg}"/>`,
    ...body,
    '</svg>',
    '',
  ].join('\n')
}

// The site's mark: a yellow dot before the name.
function mark(x, y, label, opts = {}) {
  return [`<circle cx="${x + 8}" cy="${y - 6}" r="8" fill="${C.accent}"/>`, text(x + 26, y, esc(label), { size: 18, fill: C.muted, weight: 500, ...opts })]
}

function number(x, y, value, unit, size = 40) {
  const u = unit ? `<tspan font-size="${Math.round(size * 0.5)}" font-weight="500" fill="${C.muted}" dx="6">${esc(unit)}</tspan>` : ''
  return text(x, y, `${esc(value)}${u}`, { size, fill: C.accent, weight: 600 })
}

// Short English names for finance domains, used until stats.json carries `en` per domain
// (the pipeline's taxonomy.yaml label_en). Ids not listed fall back to the id itself.
const DOMAIN_EN = {
  'asset-pricing': 'Asset Pricing & Factors',
  trading: 'Trading & Execution',
  'portfolio-risk': 'Portfolio & Risk',
  derivatives: 'Derivatives & Pricing',
  'credit-banking': 'Credit & Banking',
  'corporate-finance': 'Corporate Finance',
  'fin-nlp': 'Financial Text & NLP',
  'crypto-defi': 'Crypto & DeFi',
  'macro-policy': 'Macro & Policy',
  'insurance-household': 'Insurance & Household',
  'market-structure': 'Market Structure',
  general: 'General Finance',
}

function easternTime(isoDateTime) {
  const m = String(isoDateTime ?? '').match(/T(\d{2}):(\d{2})/)
  return m ? `${m[1]}:${m[2]}` : '20:00'
}

export const STRINGS = {
  zh: {
    hero: {
      title: 'AI+金融与量化研究资源站 · Introduction to Quantitative Finance',
      head: [
        { text: 'AI+金融与量化研究资源站', y: 156, size: 46, weight: 700, spacing: -1 },
        { text: 'Introduction to Quantitative Finance', y: 196, size: 21, muted: true },
        { text: '量化课程讲义、资料库，', y: 248, size: 21 },
        { text: '和每天更新的 AI × 金融论文雷达', y: 280, size: 21 },
      ],
      cells: [
        { unit: '讲', label: '讲义，每讲一个完整项目' },
        { unit: '份', label: '卖方金工研报' },
        { unit: '篇', label: '雷达收录 AI × 金融论文' },
        { unit: '篇', label: '开放数据集论文' },
      ],
      fresh: (latest) => `每天自动更新 · 论文数据截至 ${latest}`,
      sentence: (parts) => parts.join('。') + '。',
      fact: (c, value) => `${c.label} ${value} ${c.unit}`,
      join: '，',
    },
    domain: (d) => d.zh || d.id,
    snap: {
      title: 'FinPaperRadar 论文雷达快照',
      mark: 'FinPaperRadar · AI × 金融论文雷达',
      through: (latest) => `数据截至 ${latest}`,
      papers: '篇 AI × 金融论文在网站上',
      core: (core, year) => `其中核心论文 ${core} 篇${year ? ` · ${year} 年起` : ''}`,
      cats: (n) => `监控 ${n} 个 arXiv 分类，每天更新`,
      domainsHead: '按金融领域（前 6 个，一篇可属多个领域）',
      labelX: 536, barX: 712,
      desc: (site, domains, pause) => `论文雷达快照：网站收录 ${fmt(site.papers)} 篇 AI × 金融论文，核心 ${fmt(site.core_papers)} 篇，最新论文 ${site.latest || '—'}。`
        + (domains.length ? `按金融领域：${domains.map((d) => `${d.name} ${d.papers}`).join('，')}。` : '') + pause,
    },
    pause(schedule) {
      const next = zhDay(schedule.next_bj)
      const nextText = next.md ? `下一期预计北京时间 ${next.md}（${next.wd}）上午。` : ''
      const { special, weekend } = splitSkipped(schedule)
      const items = special.map((s) => {
        const d = zhDay(s.date)
        return s.reason === 'holiday' ? `${d.md}（${d.wd}）${s.name_zh}` : `${d.md}（${d.wd}）临时停发（${s.reason_zh || '见 arXiv 公告'}）`
      })
      if (!items.length) return `arXiv 周五、周六不发新论文。${nextText}`
      return `arXiv 停发：${items.join('；')}${weekend ? '；周五、周六本来不发' : ''}。${nextText}`
    },
    pipe: {
      title: '论文雷达每天怎么更新',
      boxes: (n) => [
        { title: 'arXiv', lines: [`${n} 个分类的新论文`, 'cs.LG、stat.ML 只收金融的'] },
        { title: '每日抓取', lines: ['GitHub Actions', '每天自动运行一次'] },
        { title: '大模型处理', lines: ['打研究标签、提取关键词', '写中文摘要、评相关度'] },
      ],
      outs: ['网站 quant.hfthnu.com', 'Hugging Face 数据集', '本 README'],
      lineSize: 17,
      desc: (n) => `arXiv ${n} 个分类 → 每日抓取（GitHub Actions）→ 大模型打标签、写中文摘要、评相关度 → 网站、Hugging Face 数据集、本 README。`,
    },
  },
  en: {
    hero: {
      title: 'Introduction to Quantitative Finance · AI+金融与量化研究资源站',
      head: [
        { text: 'Introduction to', y: 128, size: 50, weight: 700, spacing: -1 },
        { text: 'Quantitative Finance', y: 182, size: 50, weight: 700, spacing: -1 },
        { text: 'Quant course lectures, a report and paper index,', y: 240, size: 21 },
        { text: 'and a daily AI × finance paper radar', y: 272, size: 21 },
      ],
      cells: [
        { unit: 'lectures', label: 'Hands-on projects' },
        { unit: 'reports', label: 'Sell-side quant research' },
        { unit: 'papers', label: 'AI × finance, on the site' },
        { unit: 'papers', label: 'In the open dataset' },
      ],
      fresh: (latest) => `Updated daily · papers through ${latest}`,
      sentence: (parts) => parts.join('. ') + '.',
      fact: (c, value) => `${c.label}: ${value} ${c.unit}`,
      join: '; ',
    },
    domain: (d) => d.en || DOMAIN_EN[d.id] || d.id,
    snap: {
      title: 'FinPaperRadar snapshot',
      mark: 'FinPaperRadar · AI × Finance Paper Radar',
      through: (latest) => `Data through ${latest}`,
      papers: 'AI × finance papers on the site',
      core: (core, year) => `${core} core papers${year ? ` · since ${year}` : ''}`,
      cats: (n) => `${n} arXiv categories, updated daily`,
      domainsHead: 'By finance domain (top 6; a paper can have several)',
      labelX: 536, barX: 760,
      desc: (site, domains, pause) => `FinPaperRadar snapshot: ${fmt(site.papers)} AI × finance papers on the site, ${fmt(site.core_papers)} of them core; newest paper ${site.latest || '—'}.`
        + (domains.length ? ` By finance domain: ${domains.map((d) => `${d.name} ${d.papers}`).join(', ')}.` : '') + (pause ? ` ${pause}` : ''),
    },
    pause(schedule) {
      const next = schedule.next_et ? `Next announcement: ${enDay(schedule.next_et)}, ${easternTime(schedule.next_et)} US Eastern.` : ''
      const { special, weekend } = splitSkipped(schedule)
      const items = special.map((s) => `${enDay(s.date)} (${s.reason === 'holiday' ? s.name_en || 'arXiv holiday' : s.reason_en || 'deferred by arXiv'})`)
      if (!items.length) return `arXiv does not announce on Fridays or Saturdays. ${next}`.trim()
      return `arXiv paused: ${items.join(', ')}${weekend ? ', and it never announces on Fri–Sat' : ''}. ${next}`.trim()
    },
    pipe: {
      title: 'How the Radar updates every day',
      boxes: (n) => [
        { title: 'arXiv', lines: [`New papers, ${n} categories`, 'cs.LG/stat.ML: finance only'] },
        { title: 'Daily fetch', lines: ['GitHub Actions', 'runs once a day'] },
        { title: 'LLM processing', lines: ['tags and keywords,', 'summaries, relevance'] },
      ],
      outs: ['Site quant.hfthnu.com', 'Hugging Face dataset', 'This README'],
      lineSize: 16,
      desc: (n) => `arXiv, ${n} categories → daily fetch (GitHub Actions) → an LLM tags each paper, summarises it and scores its relevance → the site, the Hugging Face dataset and this README.`,
    },
  },
}

/** The text table for a language; languages without one use English. */
export function strings(lang = 'zh') {
  return STRINGS[lang] || STRINGS.en
}

function splitSkipped(schedule) {
  const skipped = [...(schedule.skipped || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)))
  return { special: skipped.filter((s) => s.reason !== 'weekend'), weekend: skipped.some((s) => s.reason === 'weekend') }
}

/** Top banner: name and what is here on the left, four numbers in 2x2 tiles on the right.
 * `facts`: { lectures, reports, sitePapers, datasetPapers, latest }. */
export function heroSvg(facts, lang = 'zh') {
  const S = strings(lang).hero
  const values = [facts.lectures, facts.reports, facts.sitePapers, facts.datasetPapers].map(fmt)
  const fresh = S.fresh(facts.latest || '—')
  const intro = S.head.slice(2).map((h) => h.text).join(' ').replace(/， /, '，')
  const desc = S.sentence([intro.replace(/[。.]$/, ''), S.cells.map((c, i) => S.fact(c, values[i])).join(S.join), fresh])
  const tiles = S.cells.flatMap((c, i) => {
    const x = 680 + (i % 2) * 242, y = 44 + Math.floor(i / 2) * 144
    return [
      `<rect x="${x}" y="${y}" width="226" height="128" rx="6" fill="${C.tile}"/>`,
      number(x + 22, y + 62, values[i], c.unit, 38),
      text(x + 22, y + 100, esc(c.label), { size: 17, fill: C.muted }),
    ]
  })
  return frame(1200, 360, S.title, desc, [
    ...mark(52, 70, 'quant.hfthnu.com', { size: 20 }),
    ...S.head.map((h) => text(52, h.y, esc(h.text), { size: h.size, weight: h.weight || 400, spacing: h.spacing || 0, fill: h.muted ? C.muted : C.fg })),
    text(52, 326, esc(fresh), { size: 17, fill: C.muted }),
    ...tiles,
  ])
}

/** One line on why the newest date stands still, built from stats.arxiv_schedule; '' when arXiv is on schedule. */
export function pauseLine(schedule, lang = 'zh') {
  return schedule?.level ? strings(lang).pause(schedule) : ''
}

function topDomains(stats, lang, n) {
  const name = strings(lang).domain
  return ((stats.site_summary || {}).domains || []).slice(0, n).map((d) => ({ ...d, name: name(d) }))
}

/** Radar snapshot card from stats.json: big numbers left, papers per finance domain right. */
export function radarSnapshotSvg(stats, { topDomains: n = 6, lang = 'zh' } = {}) {
  const S = strings(lang).snap
  const site = stats.site_summary || {}
  const summary = stats.summary || {}
  const domains = topDomains(stats, lang, n)
  const pause = pauseLine(stats.arxiv_schedule, lang)
  const holiday = stats.arxiv_schedule?.level === 'holiday'
  const W = 1200, H = pause ? 384 : 330
  const year = site.since ? String(site.since).slice(0, 4) : ''

  const max = Math.max(1, ...domains.map((d) => d.papers || 0))
  const barX = S.barX, barW = 1072 - barX, rowH = 30, top = 136
  const bars = domains.flatMap((d, i) => {
    const y = top + i * rowH
    const w = Math.max(4, Math.round((barW * (d.papers || 0)) / max))
    return [
      text(S.labelX, y + 14, esc(d.name), { size: 18 }),
      `<rect x="${barX}" y="${y}" width="${barW}" height="14" rx="3" fill="${C.track}"/>`,
      `<rect x="${barX}" y="${y}" width="${w}" height="14" rx="3" fill="${C.accent}"/>`,
      text(1148, y + 14, fmt(d.papers), { size: 18, anchor: 'end', weight: 500 }),
    ]
  })

  const body = [
    ...mark(52, 66, S.mark, { fill: C.fg, weight: 600 }),
    text(1148, 66, esc(S.through(site.latest || '—')), { size: 18, fill: C.muted, anchor: 'end' }),
    text(52, 176, fmt(site.papers), { size: 76, fill: C.accent, weight: 600, spacing: -1 }),
    text(52, 216, esc(S.papers), { size: 21 }),
    text(52, 246, esc(S.core(fmt(site.core_papers), year)), { size: 18, fill: C.muted }),
    text(52, 274, esc(S.cats(fmt(summary.monitored_categories ?? 15))), { size: 18, fill: C.muted }),
    domains.length ? text(S.labelX, 112, esc(S.domainsHead), { size: 17, fill: C.muted }) : '',
    ...bars,
  ]
  if (pause) {
    body.push(`<line x1="52" y1="320" x2="1148" y2="320" stroke="${C.rule}" stroke-width="1"/>`)
    if (holiday) body.push(`<circle cx="60" cy="350" r="6" fill="${C.accent}"/>`)
    body.push(text(holiday ? 76 : 52, 357, esc(pause), { size: 19, fill: holiday ? C.fg : C.muted }))
  }
  return frame(W, H, S.title, snapshotDescription(stats, { topDomains: n, lang }), body.filter(Boolean))
}

/** What the snapshot card says, as one sentence: its <desc> and the README alt text. */
export function snapshotDescription(stats, { topDomains: n = 6, lang = 'zh' } = {}) {
  return strings(lang).snap.desc(stats.site_summary || {}, topDomains(stats, lang, n), pauseLine(stats.arxiv_schedule, lang))
}

/** How the Radar updates every day. Only the category count changes. */
export function radarPipelineSvg({ categories = 15, lang = 'zh' } = {}) {
  const S = strings(lang).pipe
  const W = 1200, H = 276, y = 96, h = 140, boxW = 240, gap = 48
  const arrow = (x1, x2, ay) => [
    `<line x1="${x1 + 8}" y1="${ay}" x2="${x2 - 12}" y2="${ay}" stroke="${C.muted}" stroke-width="1.5"/>`,
    `<path d="M${x2 - 14} ${ay - 5} L${x2 - 6} ${ay} L${x2 - 14} ${ay + 5} Z" fill="${C.muted}"/>`,
  ]
  const body = [...mark(52, 62, S.title, { fill: C.fg, size: 20, weight: 600 })]
  S.boxes(categories).forEach((b, i) => {
    const x = 52 + i * (boxW + gap)
    body.push(`<rect x="${x}" y="${y}" width="${boxW}" height="${h}" rx="6" fill="${C.tile}"/>`)
    body.push(text(x + 20, y + 42, esc(b.title), { size: 21, weight: 600 }))
    b.lines.forEach((line, j) => body.push(text(x + 20, y + 80 + j * 28, esc(line), { size: S.lineSize, fill: C.muted })))
    body.push(...arrow(x + boxW, x + boxW + gap, y + h / 2))
  })
  const ox = 52 + 3 * (boxW + gap), oh = 40, og = 10
  S.outs.forEach((label, i) => {
    const oy = y + i * (oh + og)
    body.push(`<rect x="${ox}" y="${oy}" width="${1148 - ox}" height="${oh}" rx="6" fill="${C.tile}"/>`)
    body.push(`<circle cx="${ox + 18}" cy="${oy + oh / 2}" r="4" fill="${C.accent}"/>`)
    body.push(text(ox + 32, oy + 26, esc(label), { size: 17 }))
  })
  return frame(W, H, S.title, S.desc(categories), body)
}
