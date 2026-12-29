// Separate from the 9 legacy finance × task cells. These are editorial feeds,
// not new keys for the previous mail service.
export const channels = [
  ['research','学术研究','Academic research', [
    ['radar','AI × 金融新论文','AI × finance papers','/arxiv/'],
    ['journals','期刊与工作论文','Journals and working papers','/library/papers'],
    ['conference','会议论文','Conference papers','/library/conferences'],
    ['scholar','学者新作','New work by scholars','/library/scholars'],
  ]],
  ['market','投研与方法','Investment research',[
    ['reports','卖方研报','Sell-side research','/library/'],
    ['overseas','海外机构研究','Global research','/library/overseas'],
    ['repro','复现代码','Replication code','/library/'],
    ['tutorials','教程与方法','Tutorials','/tutorials/'],
  ]],
  // News by what it is about (12-29): the five kinds the news pages already sort by (NEWS_KINDS in
  // news/newsText.mjs). The deals library goes with capital, regulatory documents with regulation.
  ['updates','资讯与日程','News and events',[
    ['news-regulation','监管与央行','Regulators and central banks','/news/'],
    ['news-institution','金融机构落地','Adoption by financial institutions','/news/'],
    ['news-product','AI 公司与金融产品','AI companies and products','/news/'],
    ['news-capital','融资与资本市场','Funding and capital markets','/capital/'],
    ['news-research','研究与报告','Research and reports','/news/'],
    ['events','征稿与竞赛','Calls and competitions','/events/'],
  ]],
].map(([id,zh,en,rows])=>({id,zh,en,items:rows.map(([id,zh,en,path])=>({id,zh,en,path}))}))
export const feeds = channels.flatMap(group=>group.items)
// Sections as they were before 12-29, and what each became. Stored choices are read through this, so
// nobody loses a section; the account is rewritten the next time the reader saves.
const NEWS = ['news-regulation','news-institution','news-product','news-capital','news-research']
const FORMER = { funding:['news-capital'], ma:['news-capital'], funds:['news-capital'], business:['news-product'], regulation:['news-regulation'], news:NEWS }
export function currentFeeds(list) {
  const known = new Set(feeds.map(item=>item.id))
  return [...new Set((Array.isArray(list)?list:[]).flatMap(id=>FORMER[id]||[id]))].filter(id=>known.has(id))
}
export const selectedFeeds = reader => feeds.filter(item => reader?.feeds?.includes(item.id))
export function toggleGroup(selected, group) {
  const ids = group.items.map(row=>row.id)
  return ids.every(id=>selected.includes(id))
    ? selected.filter(id=>!ids.includes(id)) : [...new Set([...selected,...ids])]
}
