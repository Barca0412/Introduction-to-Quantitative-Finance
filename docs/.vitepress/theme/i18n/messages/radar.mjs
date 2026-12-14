// Text shared by the FinPaperRadar pages: the tab bar, the arXiv notice, loading states.
// Keys: 'radar.<key>'.
export default {
  zh: {
    nberTitle: 'NBER 工作论文',
    nberIntro: '论文雷达从美国国家经济研究局（NBER）的工作论文中，筛选使用 AI 方法研究金融问题的论文。点击标题查看中文解读，点击编号阅读原文。',
    nberSearch: '搜索标题、作者、编号或概括',
    nberCount: '共 {n} 篇',
    nberEmpty: '没有匹配的论文，请换个关键词。',
    nberUnavailable: '暂时没有可展示的 NBER 论文。',
    tabsLabel: '论文雷达的页面',
    dataThrough: '数据截至 {date}',
    loading: '正在读取论文数据…',
    loadFailed: '暂时无法读取数据。{error}',
    retry: '重新加载',
  },
  en: {
    nberTitle: 'NBER working papers',
    nberIntro: 'FinPaperRadar selects working papers from the National Bureau of Economic Research that apply AI to finance. Open a title for the research summary or a paper number for the original.',
    nberSearch: 'Search titles, authors, numbers or summaries',
    nberCount: ({ n }) => n === 1 ? '1 paper' : `${n} papers`,
    nberEmpty: 'No matches. Try a different search.',
    nberUnavailable: 'No NBER papers are available yet.',
    tabsLabel: 'Paper Radar pages',
    dataThrough: 'Data through {date}',
    loading: 'Loading paper data…',
    loadFailed: 'Could not load the data. {error}',
    retry: 'Try again',
  },
}
