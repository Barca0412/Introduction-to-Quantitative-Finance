// 产业专题（/industry/ 下六页）的分类名、页面名和说明文字，中英文成对写：[中文, English]。
// 数据在 data/industry/industry.json（人工核对，每条附原始出处），由 industry.data.js 在构建时读入。
// 最早的样稿在 Codex 分支 codex/quant-research-preview，12-23 移植过来，改成和资讯、会议页一致的写法。

export const sectors = {
  research: ['投研与信息分析', 'Research & analysis'],
  investment: ['量化与资产管理', 'Quant & asset management'],
  banking: ['银行与金融服务', 'Banking'],
  risk: ['风控与反欺诈', 'Risk & fraud'],
  payment: ['支付与商务', 'Payments & commerce'],
}
export const tech = {
  agents: ['智能体', 'Agents'], nlp: ['语言模型', 'Language models'], ml: ['机器学习', 'Machine learning'],
  api: ['接口支付', 'API payments'], identity: ['身份与授权', 'Identity & authorization'],
}
export const regions = {
  US: ['美国', 'United States'], CN: ['中国', 'China'], KR: ['韩国', 'South Korea'], GB: ['英国', 'United Kingdom'], AE: ['阿联酋', 'United Arab Emirates'],
}
export const roles = {
  vendor: ['技术与数据服务商', 'Technology & data'], investor: ['资产管理机构', 'Asset manager'], payment: ['支付与结算服务', 'Payments'],
  bank: ['银行与投行', 'Bank & investment bank'], lab: ['企业研究机构', 'Corporate research'],
}
export const labTypes = {
  university: ['高校团队', 'University'], firm: ['企业实验室', 'Corporate lab'], institute: ['研究机构', 'Research institute'], community: ['开源社区', 'Open-source community'],
}
// 应用的依据是哪一类材料：研究论文只说明方法可行，供应商案例是卖方说法，使用机构自己披露的最接近实际使用
export const evidence = {
  research: ['研究论文', 'Research paper'], vendor: ['供应商案例', 'Vendor case study'], user: ['使用机构披露', 'User disclosure'],
  product: ['产品说明', 'Product description'], implementation: ['实现说明', 'Implementation'], spec: ['技术规范', 'Specification'],
}
export const steps = {
  discover: ['发现与识别', 'Discovery'], order: ['下单', 'Order'], authorize: ['授权', 'Authorization'], pay: ['支付', 'Payment'], after: ['售后', 'After-sale'],
}

// 六页：概览加五个专题。顺序就是页内切换条的顺序。
export const VIEWS = ['home', 'companies', 'labs', 'applications', 'agentic-commerce', 'indicators']
export const pages = {
  home: ['产业专题', 'Industry'],
  companies: ['科技企业与金融机构', 'Companies & Institutions'],
  labs: ['实验室与行业人物', 'Labs & People'],
  applications: ['金融 AI 应用', 'Financial AI Applications'],
  'agentic-commerce': ['智能体商务与支付', 'Agentic Commerce & Payments'],
  indicators: ['产业指标', 'Industry Indicators'],
}
export const tabName = { ...pages, home: ['概览', 'Overview'] }
export const captions = {
  home: ['AI 在金融业里落到了哪些业务、由谁在做、证据是什么。每家机构、每项应用、每个团队都附原始出处，并标出依据是研究论文、供应商案例还是使用机构自己的披露。',
    'Where AI is used in financial services, who builds it and what the evidence is. Every organization, application and team links to its source, marked as a research paper, a vendor case study or the user’s own disclosure.'],
  companies: ['按业务、技术和地区查找做金融 AI 的科技企业和金融机构，每家附原始出处，并链到它的应用、协议和研究团队。',
    'Technology companies and financial institutions working on AI in finance, by business, technology and region, each linked to its source and to its applications, protocols and teams.'],
  labs: ['做金融 AI 研究的高校团队、企业实验室和开源社区，以及它们的负责人。人物的职务以所引机构页面或公告当时的写法为准。',
    'University groups, corporate labs and open-source communities doing AI research for finance, with the people who lead them. Titles follow the cited page or announcement at the time.'],
  applications: ['同一项金融业务可以有好几种做法。每项应用标出依据的类型，把研究结果、产品宣传和机构实际使用分开。',
    'Each financial task can be approached in several ways. Every application is marked by the kind of evidence behind it, keeping research results, product claims and actual use apart.'],
  'agentic-commerce': ['AI 智能体替用户找商品、下单、付款时，每一步由谁授权、商家怎么接单、售后谁负责。逐项对照各家协议和产品的原文。',
    'When an AI agent finds, orders and pays on a user’s behalf: who authorizes each step, how the merchant accepts the order and who handles after-sale. Each protocol and product is checked against its own documents.'],
  indicators: ['本站已核对样本的构成。样本没有覆盖全部市场，所以不计算行业采用率和增长率。',
    'What the checked sample on this site is made of. It does not cover the whole market, so adoption and growth rates are not computed.'],
}
export const route = (view) => (view === 'home' ? '/industry/' : `/industry/${view}/`)

// 页面上的固定文字
export const UI = {
  tabs: ['产业专题的各页', 'Industry pages'],
  checked: ['核对日期', 'Checked'],
  source: ['原始出处', 'Source'],
  all: ['全部', 'All'],
  search: ['按名称、机构或关键词搜索', 'Name, organization or keyword'],
  clear: ['清空筛选', 'Clear filters'],
  none: ['没有符合条件的条目。', 'Nothing matches these filters.'],
  // A search that finds nothing only because of the filters.
  looser: ['去掉筛选后有 {n} 条。', '{n} without the filters.'],
  looserShow: ['去掉筛选', 'Remove filters'],
  byTask: ['按业务看', 'By business'],
  byTaskLead: ['每类业务下有哪些应用、由哪些机构在做。', 'Applications and organizations in each line of business.'],
  apps: ['项应用', 'applications'],
  orgs: ['家机构', 'organizations'],
  teams: ['个团队', 'teams'],
  protocols: ['项协议与产品', 'protocols & products'],
  spotKicker: ['专题', 'In depth'],
  spotTitle: ['智能体替你下单，谁来核对授权？', 'When an agent pays for you, who checks its authority?'],
  spotText: ['商家怎么识别来访的智能体、用户同意花多少钱、退货由哪一方处理，各家协议的写法并不一样。按五个环节逐项对照原文。',
    'How a merchant recognizes an agent, how much the user agreed to spend and who handles a return differ from one protocol to the next. Compare them step by step against the originals.'],
  spotLink: ['对照协议和产品', 'Compare protocols and products'],
  teamsTitle: ['研究团队', 'Research teams'],
  teamsMore: ['全部团队', 'All teams'],
  funding: ['融资', 'Funding'],
  round: ['{r} 轮', 'Series {r}'],
  roundNone: ['轮次未披露', 'Round undisclosed'],
  amount: ['金额', 'Amount'],
  valuation: ['估值', 'Valuation'],
  lead: ['领投', 'Led by'],
  undisclosed: ['未披露', 'Undisclosed'],
  usedBy: ['相关机构', 'Organizations'],
  project: ['代表项目', 'Project'],
  stepDocumented: ['项有公开记录', 'documented'],
  matrixHead: ['协议或产品', 'Protocol or product'],
  matrixNote: ['打勾表示公开材料写到了这个环节，横线表示还没核实到。点名称看原文和适用范围。',
    'A tick means the public documents cover the step; a dash means it has not been verified. Open a name for its sources and scope.'],
  documented: ['有公开记录', 'Documented'],
  sample: ['样本', 'Sample'],
  distCompanies: ['机构按主要业务', 'Organizations by main business'],
  distApps: ['应用按依据类型', 'Applications by kind of evidence'],
  distLabs: ['研究团队按类型', 'Teams by type'],
  method: ['统计口径', 'How these are counted'],
  methodText: ['每家机构只按一个主要业务计数；每项应用按本页引用的依据类型计数；研究团队单独计数。样本随原始披露人工更新，不汇总融资金额。点横条看组成。',
    'Each organization counts once, under its main business; each application counts under the kind of evidence cited here; teams are counted separately. The sample is updated by hand from original disclosures, and funding amounts are not totalled. Open a bar to see what is in it.'],
}
