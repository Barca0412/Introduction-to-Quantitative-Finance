// Date, broker and a clean title, read from a sell-side report's file name.
// File names come in many shapes, for example:
//   2016-07-20_海通证券_选股因子系列研究（十三）：因子大讲坛
//   20170303-广发证券-低延迟趋势线与交易择时
//   择时-20190927-华泰证券-华泰金工量化择时系列：…
//   华泰证券-华泰人工智能系列之10：宏观周期指标应用于随机森林选股
//   【华泰金工】指数增强方法汇总及实例20180531
//   华福证券-市场情绪指标专题（五）：…-230302
//   1_选股因子研究系列（一）——A股市场的动量反转效应研究
// Only what the file name says is used: a report whose name carries no broker gets ''.
// Pure module (no node or vitepress imports): used by library.data.js and its tests.

// Canonical broker name -> the spellings seen in file names. Longer spellings first.
export const BROKERS = [
  ['海通证券', ['海通证券']],
  ['华泰证券', ['华泰证券', '华泰金工']],
  ['国泰君安', ['国泰君安']],
  ['申万宏源', ['申万宏源', '申银万国']],
  ['中金公司', ['中金公司', '中金']],
  ['广发证券', ['广发证券']],
  ['国信证券', ['国信证券']],
  ['国海证券', ['国海证券']],
  ['天风证券', ['天风证券']],
  ['光大证券', ['光大证券']],
  ['东吴证券', ['东吴证券']],
  ['东方证券', ['东方证券']],
  ['开源证券', ['开源证券']],
  ['中泰证券', ['中泰证券']],
  ['浙商证券', ['浙商证券']],
  ['招商证券', ['招商证券']],
  ['华福证券', ['华福证券']],
  ['华创证券', ['华创证券']],
  ['东海证券', ['东海证券']],
  ['信达证券', ['信达证券']],
  ['财通证券', ['财通证券']],
  ['华西证券', ['华西证券']],
  ['兴业证券', ['兴业证券']],
  ['安信证券', ['安信证券']],
  ['方正证券', ['方正证券']],
  ['西部证券', ['西部证券']],
  ['国金证券', ['国金证券']],
  ['长江证券', ['长江证券']],
  ['中信建投', ['中信建投']],
  ['中信证券', ['中信证券']],
  ['中信期货', ['中信期货']],
  ['民生证券', ['民生证券']],
  ['东北证券', ['东北证券']],
  ['平安证券', ['平安证券']],
  ['国盛证券', ['国盛证券']],
  ['德邦证券', ['德邦证券']],
  ['山西证券', ['山西证券']],
  ['华安证券', ['华安证券']],
  ['渤海证券', ['渤海证券']],
  ['东兴证券', ['东兴证券']],
  ['湘财证券', ['湘财证券']],
  ['中银国际', ['中银国际', '中银证券']],
  ['中投证券', ['中投证券']],
  ['联合证券', ['联合证券']],
  ['西南证券', ['西南证券']],
  ['银河证券', ['银河证券', '中国银河']],
  ['中原证券', ['中原证券']],
  ['华鑫证券', ['华鑫证券']],
  ['国联证券', ['国联证券']],
  ['太平洋证券', ['太平洋证券']],
  ['爱建证券', ['爱建证券']],
  ['财信证券', ['财信证券']],
]
// Folders in 资料/卖方金工研报 that hold one broker's series.
const FOLDER_BROKER = [['海通', '海通证券'], ['华泰', '华泰证券']]
const SPELLINGS = BROKERS.flatMap(([name, list]) => list.map((s) => [s, name])).sort((a, b) => b[0].length - a[0].length)

function isDate(y, m, d) {
  const Y = Number(y), M = Number(m), D = Number(d)
  return Y >= 1990 && Y <= 2100 && M >= 1 && M <= 12 && D >= 1 && D <= 31
}

const DIGITS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
/** '二十三' -> 23, '九十一' -> 91, '17' -> 17; 0 when it is not a number. */
export function cnNumber(text) {
  const s = String(text)
  if (/^\d+$/.test(s)) return Number(s)
  let total = 0, cur = 0
  for (const ch of s) {
    if (ch in DIGITS) cur = DIGITS[ch]
    else if (ch === '十') { total += (cur || 1) * 10; cur = 0 }
    else if (ch === '百') { total += (cur || 1) * 100; cur = 0 }
    else return 0
  }
  return total + cur
}

/** The issue number inside a series ("系列之23", "系列研究（四十六）", "（第19期）"), or 0. */
export function seriesNumber(title) {
  const m = String(title).match(/(?:系列之|系列[（(]|研究[（(]|[（(]第|专题[（(])([0-9]+|[零一二两三四五六七八九十百]+)/)
  return m ? cnNumber(m[1]) : 0
}

/** Clean title, date ('YYYY-MM-DD' or ''), year (number or 0) and broker ('' if the name has none). */
export function parseReport(stem, folder = '') {
  let s = String(stem).trim()
  let date = ''
  // A topic prefix ("择时-") and a running number ("1_") before the date or title.
  s = s.replace(/^择时-/, '').replace(/^\d{1,3}_(?=\D)/, '')
  // Leading date: 2016-07-20_ / 20170303- / 20200223_
  let m = s.match(/^(\d{4})-?(\d{2})-?(\d{2})[-_ ]+/)
  if (m && isDate(m[1], m[2], m[3])) { date = `${m[1]}-${m[2]}-${m[3]}`; s = s.slice(m[0].length) }
  // Trailing date: …20180531 / …-230302
  if (!date) {
    m = s.match(/[-_ ]?((?:19|20)\d{2})(\d{2})(\d{2})$/)
    if (m && isDate(m[1], m[2], m[3])) { date = `${m[1]}-${m[2]}-${m[3]}`; s = s.slice(0, -m[0].length) }
  }
  if (!date) {
    m = s.match(/-(\d{2})(\d{2})(\d{2})$/)
    if (m && isDate(`20${m[1]}`, m[2], m[3])) { date = `20${m[1]}-${m[2]}-${m[3]}`; s = s.slice(0, -m[0].length) }
  }
  let broker = ''
  for (const [spelling, name] of SPELLINGS) {
    if (s.includes(spelling)) { broker = name; break }
  }
  // A folder named after one broker ("海通报告", "华泰人工智能") says who wrote what is in it.
  // A folder named after a broker (the broker collection: 券商研报合集/海通证券/…) says who wrote it.
  if (!broker) broker = BROKERS.find(([name]) => name === String(folder))?.[0] || ''
  if (!broker) broker = FOLDER_BROKER.find(([prefix]) => String(folder).startsWith(prefix))?.[1] || ''
  // Strip the broker where it is only a label: "海通证券_…", "【华泰金工】…", "…-海通证券", "中金 _ …".
  s = s
    .replace(/【洞见研报DJyanbao\.com】/g, '')
    .replace(new RegExp(`^【(${SPELLINGS.map(([x]) => x).join('|')})】\\s*`), '')
    .replace(new RegExp(`^(${SPELLINGS.map(([x]) => x).join('|')})\\s*[-_－]\\s*`), '')
    .replace(new RegExp(`\\s*[-_]\\s*(${SPELLINGS.map(([x]) => x).join('|')})$`), '')
    .replace(/^(金融工程|投资策略)[_：:]\s*/, '')
    .replace(/[_]/g, ' ')
    .replace(/\s*-\s*副本(\s*\(\d+\))?$/, '').replace(/\s*\(\d+\)$/, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[-—_\s]+$/, '')
    .trim()
  return { title: s, date, year: date ? Number(date.slice(0, 4)) : 0, broker, seq: seriesNumber(s) }
}
