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
  ['capital','资本与产业','Capital and industry',[
    ['funding','股权融资','Equity financing','/capital/'],
    ['ma','并购与上市','M&A and listings','/capital/'],
    ['funds','AI 专项基金','AI funds','/capital/'],
    ['business','金融 AI 应用','AI applications','/industry/'],
  ]],
  ['updates','资讯与日程','News and events',[
    ['news','每日资讯','News','/news/'],
    ['regulation','监管动态','Regulation','/regulation/'],
    ['events','征稿与竞赛','Calls and competitions','/events/'],
  ]],
].map(([id,zh,en,rows])=>({id,zh,en,items:rows.map(([id,zh,en,path])=>({id,zh,en,path}))}))
export const feeds = channels.flatMap(group=>group.items)
export const selectedFeeds = reader => feeds.filter(item => reader?.feeds?.includes(item.id))
export function toggleGroup(selected, group) {
  const ids = group.items.map(row=>row.id)
  return ids.every(id=>selected.includes(id))
    ? selected.filter(id=>!ids.includes(id)) : [...new Set([...selected,...ids])]
}
