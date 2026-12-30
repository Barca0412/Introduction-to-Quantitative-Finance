// Shared by the computer-science conference overview (CsConferences.vue), each conference's page
// (CsVenuePage.vue) and their build-time routes (scripts/site/cs_venue_pages.mjs).

/** Papers per (venue, year): Map "venue:year" -> n. */
export function cellCounts(rows) {
  const n = new Map()
  for (const r of rows) n.set(`${r.venue}:${r.year}`, (n.get(`${r.venue}:${r.year}`) || 0) + 1)
  return n
}

/** Venues, most papers first. */
export function venueOrder(rows) {
  const n = new Map()
  for (const r of rows) n.set(r.venue, (n.get(r.venue) || 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id, total]) => ({ id, total }))
}

export const hasAward = (r) => (r.aw || []).some((a) => a.k === 'award')
export const hasTalk = (r) => (r.aw || []).length > 0

/** 1 for a winner, 2 for runner-up or mention, 3 for an oral or spotlight, 9 for none. */
export function awardRank(r) {
  let best = 9
  for (const a of r.aw || []) {
    const n = String(a.n || '')
    const rank = a.k !== 'award' ? 3 : /runner|honou?r|mention|提名|亚军|二等|三等/i.test(n) ? 2 : 1
    best = Math.min(best, rank)
  }
  return best
}

/** Winners first, then runners-up and mentions, then orals and spotlights, then the rest in title order. */
export const awardFirst = (a, b) => (awardRank(a) - awardRank(b)) || (a.tz || a.t).localeCompare(b.tz || b.t)

/** Count of each value of r[key] (a list), most first. */
export function tagCounts(rows, key) {
  const n = new Map()
  for (const r of rows) for (const v of r[key] || []) n.set(v, (n.get(v) || 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

/**
 * What one conference's page shows above its list: papers per year, the share using AI, topics of
 * the latest year with tags, awards and talks, and the institutions with the most papers.
 */
export function venueFacts(rows, venue) {
  const own = rows.filter((r) => r.venue === venue)
  const years = [...new Set(own.map((r) => r.year))].sort((a, b) => a - b)
  const perYear = years.map((y) => ({ y, n: own.filter((r) => r.year === y).length }))
  const latest = years.at(-1)
  const tagged = own.filter((r) => r.year === latest && r.tt?.length)
  const inst = new Map()
  let withInst = 0
  for (const r of own) {
    if (!r.inst?.length) continue
    withInst++
    for (const name of new Set(r.inst)) inst.set(name, (inst.get(name) || 0) + 1)
  }
  return {
    total: own.length,
    from: years[0],
    to: latest,
    ai: own.filter((r) => r.ai === 'yes').length,
    perYear,
    latest,
    latestTagged: tagged.length,
    topics: tagCounts(tagged, 'tt').slice(0, 8),
    awards: own.filter(hasTalk).sort((a, b) => b.year - a.year || awardFirst(a, b))
      .map((r) => ({ id: r.id, year: r.year, t: r.t, tz: r.tz || '', aw: r.aw, radar: r.radar || '', p: r.p || '', u: r.u })),
    withInst,
    inst: [...inst.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10),
  }
}

/** /library/cs/<venue>/ in the given language. */
export const venuePath = (id, code) => `${code === 'zh' ? '' : `/${code}`}/library/cs/${id}/`

/**
 * An award as the list shows it: 「最佳论文 2024」 on Chinese pages for the common kinds, the
 * official name otherwise (and always on English pages), then the year.
 */
const AWARD_ZH = [
  [/oral/i, '口头报告'],
  [/spotlight/i, '亮点报告'],
  [/young (researcher|scholar)/i, '青年学者最佳论文奖'],
  [/xia yihong|yihong xia/i, '夏一红最佳论文奖'],
  [/xi ?yue/i, '喜岳最佳论文奖'],
  [/(industry|applied).*runner[- ]?up|runner[- ]?up.*(industry|applied)/i, '最佳应用论文亚军'],
  [/best (industry|applied|ads)/i, '最佳应用论文'],
  [/runner[- ]?up/i, '最佳论文亚军'],
  [/honou?r(able|ary) mention/i, '最佳论文荣誉提名'],
  [/best student paper/i, '最佳学生论文'],
  [/best demo/i, '最佳演示'],
  [/sac highlight|area chair/i, '领域主席推荐论文'],
  [/outstanding paper|distinguished paper/i, '杰出论文'],
  [/best (conference |full |research )?papers?/i, '最佳论文'],
]
// 英文页上，名单本来是中文的奖项（CFRC、中国金融学年会、《金融研究》）给一个英文说法
const AWARD_EN = [
  [/青年学者.*中文/, 'Young Scholar Best Chinese Paper Award'],
  [/青年学者/, 'Young Scholar Best Paper Award'],
  [/夏一红/, 'Xia Yihong Best Paper Award'],
  [/喜岳/, 'XiYue Best Paper Award'],
  [/公司金融/, 'Best Corporate Finance Paper Award'],
  [/行为金融/, 'Best Behavioral Finance Paper Award'],
  [/资产定价/, 'Best Asset Pricing Paper Award'],
  [/新结构金融/, 'New Structural Finance Best Paper Award'],
  [/金融中介/, 'Best Financial Intermediation Paper Award'],
  [/一等奖/, 'Outstanding Paper Award, First Prize'],
  [/二等奖/, 'Outstanding Paper Award, Second Prize'],
  [/三等奖/, 'Outstanding Paper Award, Third Prize'],
  [/优秀论文/, 'Outstanding Paper Award'],
  [/最佳/, 'Best Paper Award'],
]
export function awardLabel(award, year, zh) {
  const name = String(award.n || '')
  // 名单本来就是中文的照原样写（「最佳公司金融论文奖」）
  const han = /[\u4e00-\u9fff]/.test(name)
  const rule = zh ? !han && AWARD_ZH.find(([re]) => re.test(name)) : han && AWARD_EN.find(([re]) => re.test(name))
  const base = rule ? rule[1] : name.replace(/\b(19|20)\d{2}\b/g, '').replace(/\s{2,}/g, ' ').trim()
  return `${base} ${year}`
}
