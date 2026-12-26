// English names for the library's folder groups (资料/卖方金工研报/<series>, 论文/<topic>/...).
// The folders stay Chinese in the repository; English pages show "English name (原名)" and keep
// the Chinese name for anchors and GitHub links. Used by scripts/site/gen_library.mjs and
// theme/components/library/ReportCatalog.vue; no vitepress or node imports.
export const GROUP_SEGMENTS_EN = {
  多因子: 'Multi-factor models',
  海通报告: 'Haitong Securities: stock-selection factor series',
  华泰多因子系列: 'Huatai Securities: multi-factor series',
  华泰人工智能: 'Huatai Securities: AI series',
  基金研究: 'Fund research',
  量化前景: 'Quant industry outlook',
  另类交易策略系列: 'Alternative trading strategies series',
  期货量化: 'Futures quant',
  '研报复现': 'Reports with replication code',
  量化基本面: 'Quantitative fundamentals',
  因子构建: 'Factor construction',
  择时: 'Market timing',
  组合优化: 'Portfolio optimization',
  研报复现相关论文: 'Papers behind the reproduced reports',
  券商研报合集: 'Sell-side research collection',
  因子挖掘与AI量化论文: 'Alpha mining and AI quant papers',
  行为金融学论文: 'Behavioral finance papers',
  投资者情绪相关论文: 'Investor sentiment papers',
  投资者情绪与新闻媒体情绪: 'Investor and news-media sentiment',
  复杂网络: 'Complex networks',
  综述类: 'Surveys',
  'Top Journals': 'Leading Chinese journals',
  "Papers in Teacher's book": 'Papers cited in the course textbook',
  'NLP Learning Books': 'NLP books',
  管理世界: 'Management World',
  金融研究: 'Journal of Financial Research',
  经济研究: 'Economic Research Journal',
  管理科学学报: 'Journal of Management Sciences in China',
  经济学季刊: 'China Economic Quarterly',
  世界经济: 'The Journal of World Economy',
  数量经济技术经济研究: 'Journal of Quantitative & Technological Economics',
  统计研究: 'Statistical Research',
  中国工业经济: 'China Industrial Economics',
}

/**
 * A group name ('投资者情绪相关论文 / Top Journals / 金融研究') in language `code`:
 * { name, original } where original is the repository's own name when it differs (shown in
 * brackets), or ''. Unknown segments stay as they are.
 */
export function groupName(name, code = 'zh') {
  if (code === 'zh') return { name, original: '' }
  const translated = String(name).split(' / ').map((part) => GROUP_SEGMENTS_EN[part] || part).join(' / ')
  return { name: translated, original: translated === name ? '' : name }
}

/** A file name without copy markers (' - 副本', ' (1)') that add nothing for readers. */
export const cleanFileTitle = (title) => String(title).replace(/\s*-\s*副本(\s*\(\d+\))?$/, '').replace(/\s*\(\d+\)$/, '').trim()
