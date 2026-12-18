// Shared by build-time redirects and tutorial/method backlinks.
export const METHOD_ROUTES = {
  '/wiki': '/library/opensource',
  '/wiki/framework': '/resources/method-framework',
  '/wiki/data': '/resources/method-data',
  '/wiki/factors': '/resources/method-factors',
  '/wiki/factors/fundamental': '/resources/method-fundamental',
  '/wiki/factors/technical': '/resources/method-technical',
  '/wiki/factors/ml-factors': '/resources/method-ml-factors',
  '/wiki/factors/llm-factors': '/resources/method-llm-factors',
  '/wiki/backtest': '/resources/method-backtest',
  '/wiki/portfolio': '/resources/method-portfolio',
  '/wiki/sentiment': '/resources/method-sentiment',
}
export const LEGACY_ROUTES = {
  // The open-source list joined the library (资料库) on 2026-12-18; the method notes stay under /resources/.
  'resources/': 'library/opensource',
  'en/resources/': 'en/library/opensource',
  'guide/': 'library/opensource',
  'guide/framework': 'resources/method-framework',
  'data/': 'resources/method-data',
  'factors/': 'resources/method-factors',
  'factors/fundamental': 'resources/method-fundamental',
  'factors/technical': 'resources/method-technical',
  'factors/ml-factors': 'resources/method-ml-factors',
  'factors/llm-factors': 'resources/method-llm-factors',
  'backtest/': 'resources/method-backtest',
  'portfolio/': 'resources/method-portfolio',
  'sentiment/': 'resources/method-sentiment',
  ...Object.fromEntries(Object.entries(METHOD_ROUTES).map(([from, to]) => [
    from === '/wiki' || from === '/wiki/factors' ? `${from.slice(1)}/` : from.slice(1), to.slice(1),
  ])),
}
// Method notes in sidebar order, with their names in each language.
export const METHODS = [
  ['framework', '多因子投研框架', 'Multi-factor research framework'], ['data', '数据源与另类数据', 'Data sources & alternative data'],
  ['factors', '因子挖掘', 'Factor mining'], ['fundamental', '基本面因子', 'Fundamental factors'],
  ['technical', '技术因子', 'Technical factors'], ['ml-factors', '机器学习因子', 'Machine-learning factors'],
  ['llm-factors', 'LLM 因子挖掘', 'LLM factor mining'], ['backtest', '回测框架', 'Backtesting frameworks'],
  ['portfolio', '投资组合优化', 'Portfolio optimization'], ['sentiment', '投资者情绪与行为金融', 'Investor sentiment & behavioral finance'],
].map(([slug, zh, en]) => ({ slug, zh, en }))
/** Sidebar entries for the method notes; `prefix` is the language folder ('' or 'en'). */
export const methodNav = (code = 'zh', prefix = '') =>
  METHODS.map((m) => ({ text: m[code] || m.en, link: `${prefix ? `/${prefix}` : ''}/resources/method-${m.slug}` }))
export const METHOD_NAV = methodNav('zh')
