// Text shared by the FinPaperRadar pages: the tab bar, the arXiv notice, loading states.
// Keys: 'radar.<key>'.
export default {
  zh: {
    tabsLabel: '论文雷达的页面',
    dataThrough: '数据截至 {date}',
    // The update line (components/radar/radarStatus.mjs), written into the HTML at build time.
    statusDaily: '每天自动更新',
    statusUpdated: '上次更新 {day} {time}（北京时间）',
    statusLatest: '最新论文 {date}',
    statusWeekend: 'arXiv 周末不发布',
    statusPaused: 'arXiv 暂停发布',
    statusNext: '{reason}，下次更新{weekday}（{day}）',
    loading: '正在读取论文数据…',
    loadFailed: '暂时无法读取数据。{error}',
    retry: '重新加载',
  },
  en: {
    tabsLabel: 'Paper Radar pages',
    dataThrough: 'Data through {date}',
    statusDaily: 'Updated automatically every day',
    statusUpdated: 'Last updated {day}, {time} Beijing time',
    statusLatest: 'Newest papers {date}',
    statusWeekend: 'arXiv does not announce at weekends',
    statusPaused: 'arXiv paused announcements',
    statusNext: '{reason}; next update {weekday} {day}',
    loading: 'Loading paper data…',
    loadFailed: 'Could not load the data. {error}',
    retry: 'Try again',
  },
}
