// 全站栏目（2026-12-22 定的结构，见 reports/site-roadmap/站点结构与访问路径_2026-12-22.md）。
// 页头的一级栏目和下拉、手机底栏和「更多」面板都从这一份清单取；以后各页顶上的栏目条也用它。
//
// 每个栏目：
//   key    栏目名的文案 key（site.<key>）
//   href   点栏目名去的页面：研究、开源与数据去各自的总览页（/research/、/open/），资讯去每日资讯，资本与产业去融资与交易
//   split  页头里在它前面画一道竖线：左边四个是“看内容”的，右边两个是“拿来用”的
//   groups 下拉里的二级栏目：[文案 key, 路径, 只在哪种语言显示]；路径为 null 的是“开发中”，不能点
//   match  当前页属于这个栏目时，页头里这一项加粗（路径已去掉语言前缀）
//   ready  false 时先不显示（还没上线的栏目）
export const SECTIONS = [
  {
    id: 'research', key: 'navResearch', href: '/research/',
    groups: [
      { key: 'secAcademic', items: [['secRadar', '/arxiv/'], ['secJournal', '/library/papers'], ['secConferences', '/library/conferences'], ['secScholars', '/library/scholars']] },
      { key: 'secIndustry', items: [['secReports', '/library/'], ['secOverseas', '/library/overseas']] },
    ],
    match: /^\/(?:research|arxiv|paper|library(?!\/opensource(?:\/|$)))(?:\/|$)/,
  },
  {
    id: 'capital', key: 'navCapital', href: '/capital/',
    groups: [{ items: [['secDeals', '/capital/'], ['secIndustryTopics', '/industry/']] }],
    match: /^\/(?:capital|industry)(?:\/|$)/,
  },
  {
    id: 'news', key: 'navNews', href: '/news/',
    // 周报（/weekly/）12-23 起不放进二级栏目，页面还在，栏目条上算在每日资讯下面
    groups: [{ items: [['secDaily', '/news/'], ['secRegulation', '/regulation/'], ['secEvents', '/events/']] }],
    match: /^\/(?:news|weekly|events|regulation)(?:\/|$)/,
  },
  { id: 'atlas', key: 'navAtlas', href: '/atlas/', match: /^\/atlas(?:\/|$)/ },
  {
    id: 'open', key: 'navOpen', href: '/open/', split: true,
    groups: [{ items: [['secOpensource', '/library/opensource'], ['secRepro', null], ['secData', null], ['secFactors', null], ['secTutorials', '/tutorials/']] }],
    match: /^\/(?:open|library\/opensource|tutorials|wiki|resources)(?:\/|$)/,
  },
  { id: 'agent', key: 'navAgent', href: '/agent/', match: /^\/agent(?:\/|$)/ },
]

// 当前语言下要显示的栏目（去掉还没上线的栏目和别的语言才有的条目）
export function sectionsFor(code) {
  return SECTIONS.filter((s) => s.ready !== false).map((s) => ({
    ...s,
    groups: s.groups?.map((g) => ({ ...g, items: g.items.filter(([, , only]) => !only || only === code) })),
  }))
}

// 当前页属于哪个栏目；不属于任何栏目（首页、投稿与联系、关于）时返回 undefined
export const sectionOf = (path) => SECTIONS.find((s) => s.ready !== false && s.match.test(path))?.id

// 是不是栏目自己的总览页（/research/、/open/）：总览页上不显示栏目条，页面本身就是这一栏的目录
// （资讯的栏目名直接进每日资讯，那是它的子栏目，不算总览页）
const trim = (p) => p.replace(/\/$/, '')
export const isSectionHome = (path) => SECTIONS.some((s) => s.ready !== false && s.groups
  && !s.groups.some((g) => g.items.some(([, href]) => href === s.href)) && trim(s.href) === trim(path))

// 栏目条上哪一项算“当前”：多数按网址前缀；几处详情页归到它所属的列表（单篇期刊论文归期刊、会议场次归会议论文、
// 研报阅读页归卖方投研报告、往期资讯和周报归每日资讯、方法笔记和学习资源归教程）。
const ITEM_MATCH = {
  '/arxiv/': /^\/arxiv(?:\/|$)/,
  '/news/': /^\/(?:news|weekly)(?:\/|$)/,
  '/library/papers': /^\/library\/(?:papers|paper|author)(?:\/|$)/,
  // 全景图里的论文页 /paper/… 也亮「会议论文」（12-28）
  '/library/conferences': /^\/(?:library\/(?:conferences|session)|paper)(?:\/|$)/,
  '/library/': /^\/library\/(?:(?:code|read|reports)\/?)?$/,
  '/tutorials/': /^\/(?:tutorials|wiki|resources)(?:\/|$)/,
}
// One shared reader handles papers and reports. Resolve the collection from the
// hosted file path, using the same split as the PDF reader's return link.
export function collectionPath(path, search = '') {
  if (trim(path) !== '/library/read') return path
  const file = new URLSearchParams(search).get('f')
  return file && !file.startsWith('资料/') ? '/library/papers' : '/library/'
}
export function isCurrentItem(href, path) {
  if (!href) return false
  const re = ITEM_MATCH[href]
  if (re) return re.test(path)
  const base = href.replace(/\/$/, '')
  return path === base || path.startsWith(`${base}/`)
}
