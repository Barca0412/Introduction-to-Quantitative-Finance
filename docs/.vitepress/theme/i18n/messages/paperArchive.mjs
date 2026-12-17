// Text for the papers by month (/arxiv/archive/ and /arxiv/archive/<yyyy-mm>/, RadarArchive.vue).
// Keys are used as 'paperArchive.<key>'; see ../core.mjs.
const papers = (n) => `${n} AI-in-finance ${Number(n) === 1 ? 'paper' : 'papers'}`

export default {
  zh: {
    fromList: '按月份浏览全部论文',
    listTitle: '按月份浏览全部论文',
    listLead: '论文雷达收录的全部 AI × 金融论文，按论文日期分月列出。2026 年以前的论文不多，放在同一页。',
    crumb: '按月份',
    earlier: '2026 年以前',
    title: '{month}的 AI × 金融论文',
    titleEarlier: '2026 年以前的 AI × 金融论文',
    description: ({ month, n, current }) => `${month}${current ? '到目前为止' : ''}的 ${n} 篇 AI × 金融论文，每篇附一句话总结和单独页面的链接。来自论文雷达 FinPaperRadar。`,
    lead: ({ n, core, current }) => `${current ? '本月到目前为止收录' : '共收录'} ${n} 篇，其中核心 ${core} 篇，按日期从新到旧排列。`,
    yearOnly: '只知道年份的会议论文也列在这一页，日期处只写年份。',
    count: ({ n, core }) => `${n} 篇，核心 ${core} 篇`,
    current: '每天更新',
    core: '核心',
    otherMonths: '其他月份',
    allMonths: '全部月份',
    empty: '暂时没有可展示的论文。',
  },
  en: {
    fromList: 'Browse all papers by month',
    listTitle: 'All AI in finance papers by month',
    listLead: 'Every AI-in-finance paper in FinPaperRadar, by the month of the paper. The few papers from before 2026 share one page.',
    crumb: 'By month',
    earlier: 'Before 2026',
    title: 'AI in Finance Papers, {month}',
    titleEarlier: 'AI in Finance Papers from before 2026',
    description: ({ month, n, current, earlier }) => `${papers(n)} from ${earlier ? 'before 2026' : month}${current ? ' so far' : ''} in FinPaperRadar, each with a one-line summary and a link to its own page.`,
    lead: ({ n, core, current }) => `${papers(n)}${current ? ' so far this month' : ''}, ${core} of them core, newest first.`,
    yearOnly: 'Conference papers known only by their year are also listed here, with the year alone as their date.',
    count: ({ n, core }) => `${n} ${Number(n) === 1 ? 'paper' : 'papers'}, ${core} core`,
    current: 'updated daily',
    core: 'Core',
    otherMonths: 'Other months',
    allMonths: 'All months',
    empty: 'No papers are available yet.',
  },
}
