import { HOSTED } from '../../docs/.vitepress/theme/components/agent/access.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { LEGACY_ROUTES } from './routes.mjs'
import { LOCALES, localizePath } from '../../docs/.vitepress/locales.mjs'
import { fivePoints, feedPath } from '../../docs/.vitepress/theme/components/radar/radarFacts.mjs'
import { newsFeedPath, newsIndexed } from '../../docs/.vitepress/theme/components/news/newsText.mjs'

// llms.txt (https://llmstxt.org): what the site is, its pages with one line each, the
// radar's data files, and how to cite. Each non-root language has its own section; a
// language without an entry here is left out of llms.txt until its section is written.
const ROOT_PAGES = [
  ['首页', '/', '网站做什么、给谁用，以及各栏目入口'],
  ['Agent 接入', '/agent/', '把本站接进 DeepSeek Harness、Claude、ChatGPT、Codex 等 AI 工具，免费免登录查论文、顶刊、卖方投研报告、资讯、会议报告和其他栏目'],
  ['教程', '/tutorials/', '两篇和 AI 一起做的 A 股量化实战讲义：CAPM Beta，价值效应与规模效应'],
  ['资料库', '/library/', '国内券商的金融工程研报（可按系列、券商、时间筛选，在线阅读）、海外机构的量化研究、金融学期刊新论文与主题精选论文、金融学会议和计算机会议中的金融相关论文'],
  ['资料库 · 学者名录', '/library/scholars', 'NBER 资产定价、公司金融、国际金融与宏观经济学、货币经济学四个研究项目的学者，以及发表过 AI × 金融论文的计算机学者和经济学者，附机构与工作论文链接'],
  ['资料库 · 开源项目', '/library/opensource', '精选的量化开源项目：多因子框架、回测引擎、因子挖掘、组合优化、数据接口等，每项一句推荐理由'],
  ['研究方法', '/resources/method-framework', '多因子研究流程的方法笔记：数据、因子、回测、组合优化、投资者情绪'],
  ['AI × 金融论文雷达 FinPaperRadar', '/arxiv/', '每天从 arXiv 挑出 AI × 金融论文，写中文总结，按领域、任务和方法分类'],
  ['AI × 金融全景图', '/atlas/', 'AI × 金融领域的四张图：五条研究路线的演进图、按业务环节与业务板块划分的金融业务地图、2020 年以来论文与代表性工作的研究关系图、GitHub 星标数与年均被引次数构成的影响力分布；数据公开下载'],
  ['FinPaperRadar 论文列表', '/arxiv/papers', '按领域、任务、方法和关键词筛选论文'],
  ['FinPaperRadar 论文按月份', '/arxiv/archive/', '全部论文按月份分页列出，每篇附一句话总结和单独页面的链接'],
  ['FinPaperRadar 说明与数据下载', '/arxiv/about', '选文标准、数据来源、下载与引用方式'],
  // The news page is listed once its trial run is over (newsText.mjs).
  ...(newsIndexed('zh') ? [['AI × 金融资讯', '/news/', '每天收集监管、央行、金融机构、AI 公司和融资方面的 AI × 金融新闻，每个事件一句话概括附原文链接，每周一期；每个事件另有一页（/news/item/<编号>/），列出最原始的来源和其他报道']] : []),
  ['会议、征稿与竞赛', '/events/', '金融学、计算机和 AI × 金融方向的学术会议、专题研讨会与竞赛的截稿、报名和会期，取自主办方官网并写明核对日期，截稿时刻换算成北京时间，可订阅 .ics 日历'],
  ['监管原文与时间线', '/regulation/', '各地金融监管机构关于人工智能的原文（法律、规章、指引、通函、征求意见稿、报告），按议题串成时间线，标出约束力、生效日和征求意见截止日，附机构原文链接和核对日期'],
  ['资本：AI × 金融的融资与交易', '/capital/', 'AI 投研、量化与资管、银行与信贷、风控与合规、支付、保险六个方向的 AI 公司的股权融资、并购、上市、战略投资和 AI 专项基金，按季度、方向和地区统计，每笔附公告原文链接和核对日期'],
  ['产业专题', '/industry/', '做金融 AI 的科技企业与金融机构、实验室与行业人物、金融 AI 应用（标出依据是研究论文、供应商案例还是使用机构披露）、智能体商务与支付协议对照和样本指标，每条附原始出处和核对日期'],
  ['投稿与联系', '/contact', '推荐资源、投稿和合作的方式'],
  ['关于与引用', '/about', '谁在维护、内容授权、如何引用本项目和数据集'],
  ['更新日志', '/changelog', '网站自 2026 年 11 月上线以来的主要功能更新，按版本记录'],
]
export const LLMS_SECTIONS = {
  en: {
    heading: 'English version',
    intro: 'The same site in English. The two lectures and the weekly digest are still in Chinese, and English paper summaries are being added. Each paper in FinPaperRadar has its own page at /en/arxiv/paper/<id>/ (the arXiv id, or e.g. nber-w34861 for other sources); papers with an English summary are listed in sitemap.xml. When citing, use these URLs and credit the Hunan University FinTech Association, Quant Group.',
    pages: [
      ['Home', '/', 'What the site is for and where each section is'],
      ['Agent access', '/agent/', 'Connect this site to DeepSeek Harness, Claude, ChatGPT, Codex and other AI tools to search papers, top journals, sell-side research reports, news, conference talks and every other section, free and without sign-in'],
      ['Tutorials (lectures in Chinese)', '/tutorials/', 'Two hands-on China A-share lectures done with AI: CAPM beta, and the size and value effects'],
      ['Library', '/library/', 'Quant research reports from Chinese brokers (filter by series, broker and date; read online), quant research from international firms, new finance journal papers and selected papers, and papers from finance conferences and finance papers at computer-science conferences'],
      ['Library: scholar directory', '/library/scholars', 'Members of the NBER Asset Pricing, Corporate Finance, International Finance and Macroeconomics, and Monetary Economics programs, and computer scientists and economists with AI × finance papers, with affiliations and links to their working papers'],
      ['Library: open-source projects', '/library/opensource', 'Selected open-source quant projects: multi-factor frameworks, backtesting engines, factor mining, portfolio optimization, data APIs and more, each with a one-line reason to use it'],
      ['Research methods', '/resources/method-framework', 'Notes on the multi-factor research workflow: data, factors, backtesting, portfolio optimization, investor sentiment'],
      ['FinPaperRadar: AI × Finance Paper Radar', '/arxiv/', 'A daily selection of AI × finance papers from arXiv, classified by finance area, task and method'],
      ['AI × Finance Atlas', '/atlas/', 'AI × finance in four figures: the lineage of five lines of research, a business map by business stage and segment, a research map of papers since 2020 and representative work, and impact by GitHub stars and citations per year; open data'],
      ['FinPaperRadar paper list', '/arxiv/papers', 'Filter the papers by area, task, method and keyword'],
      ['FinPaperRadar papers by month', '/arxiv/archive/', 'Every paper, month by month, with a one-line summary and a link to its own page'],
      ['FinPaperRadar trends', '/arxiv/trends', 'How the topics and methods change week by week'],
      ['FinPaperRadar people and institutions', '/arxiv/people', 'The institutions and authors with the most papers'],
      ['About FinPaperRadar and its dataset', '/arxiv/about', 'Selection criteria, data sources, download and citation'],
      ['FinPaperRadar FAQ', '/arxiv/faq', 'Is there a daily digest of AI-in-finance papers, how papers are selected, update frequency, RSS and data, citation'],
      ['FinPaperRadar weekly digests', '/arxiv/weekly/', "One page per week with that week's core papers and their English summaries"],
      ...(newsIndexed('en') ? [['AI in finance news', '/news/', 'AI-in-finance news from regulators, central banks, financial firms, AI companies and the press, one line each with links to the original reports; one issue per week, and a page per story (/en/news/item/<id>/) with its most original source']] : []),
      ['Conferences, calls & competitions', '/events/', 'Paper deadlines, registration and event dates of conferences, workshops and competitions in finance, computer science and AI × finance, from the organizers’ websites with the date checked; deadlines also in Beijing time; .ics calendar'],
      ['Regulatory sources & timeline', '/regulation/', 'Financial regulators’ original documents on AI (laws, rules, guidance, circulars, consultations, reports), linked into timelines by topic, with how binding each is, effective dates, comment deadlines, the official link and the date checked'],
      ['Capital: AI × finance funding and deals', '/capital/', 'Equity rounds, acquisitions, IPOs, strategic investments and AI funds of AI companies in research, quant and asset management, banking, risk and compliance, payments and insurance, by quarter, area and region, each linked to the announcement and dated when checked'],
      ['Industry', '/industry/', 'Companies and financial institutions working on AI in finance, labs and people, financial AI applications marked by the kind of evidence (research, vendor case study or user disclosure), agentic commerce and payment protocols compared, and sample indicators, each with its source and the date checked'],
      ['Contribute and contact', '/contact', 'How to suggest resources, contribute or get in touch'],
      ['About and citation', '/about', 'Who maintains the site, licenses, and how to cite the project and the dataset'],
      ['Changelog', '/changelog', 'Major updates to the site by version since its launch in November 2026'],
    ],
  },
}
const link = (origin, [name, path, note], code) => `- [${name}](${origin}${code ? localizePath(path, code) : path})${note ? `: ${note}` : ''}`
export function llmsLocaleSections(origin) {
  return LOCALES.filter((l) => l.prefix && LLMS_SECTIONS[l.code]).map((l) => {
    const x = LLMS_SECTIONS[l.code]
    return `## ${x.heading}\n\n${x.intro}\n\n${x.pages.map((page) => link(origin, page, l.code)).join('\n')}\n\n`
  }).join('')
}
/** The radar's numbers for llms.txt, from the built manifest (null when it is missing). */
export function radarFacts(outDir) {
  try {
    const m = JSON.parse(readFileSync(join(outDir, 'arxiv-data', 'manifest.json'), 'utf8'))
    return { papers: m.total_papers, latest: m.latest_published_date, built: String(m.generated_at || '').slice(0, 10), english: m.english?.papers ?? 0 }
  } catch { return null }
}
/**
 * The first lines of llms.txt: FinPaperRadar in one sentence (what it is, how often it is
 * updated, how many papers), in English and Chinese, with the manifest's numbers and date.
 */
export function radarLine(facts) {
  if (!facts?.papers) {
    return [
      'FinPaperRadar is a free, daily-updated index of AI-in-finance research papers from arXiv, NBER working papers and top conferences, each with a structured summary.',
      'FinPaperRadar（AI × 金融论文雷达）每天更新，收录用 AI 方法研究金融问题的论文，每篇附结构化总结。',
    ]
  }
  const english = facts.english >= facts.papers ? 'in English and Chinese' : `in Chinese (English for ${facts.english} so far)`
  const englishZh = facts.english >= facts.papers ? '中英文' : `中文（已有 ${facts.english} 篇附英文）`
  return [
    `FinPaperRadar is a free, daily-updated index of AI-in-finance research papers from arXiv, NBER working papers and top conferences: ${facts.papers} papers as of ${facts.built}, each with a structured summary ${english}.`,
    `FinPaperRadar（AI × 金融论文雷达）每天更新，收录 arXiv、NBER 工作论文和顶会里用 AI 方法研究金融问题的论文；截至 ${facts.built} 共 ${facts.papers} 篇，每篇附${englishZh}结构化总结。`,
  ]
}
export function llmsText(origin, { facts = null, hfDataset = '', radar = null } = {}) {
  const repo = 'https://github.com/Barca0412/Introduction-to-Quantitative-Finance'
  const data = [
    `- [FinPaperRadar RSS (English)](${origin}${feedPath('en')}): 最新论文 / the newest papers, with English summaries`,
    `- [FinPaperRadar RSS (中文)](${origin}${feedPath('zh')}): 最新论文，附中文总结 / the newest papers, with Chinese summaries`,
    ...LOCALES.filter((l) => newsIndexed(l.code)).map((l) => `- [AI × 金融资讯 RSS (${l.code === 'zh' ? '中文' : 'English'})](${origin}${newsFeedPath(l.code)}): 最新的 AI × 金融新闻 / the newest AI-in-finance news`),
    `- [Agent data catalog v1 (JSON)](${origin}/data/v1/catalog.json): 网站各栏目的数据，包括论文、顶刊论文、会议议程、卖方投研报告、资讯、学者、机构研究、融资与交易、监管、征稿与竞赛 / every section's data (papers, top-journal papers, meetings, sell-side reports, news, scholars, research, deals, regulation, events and more) with counts, timestamps and SHA-256 hashes`,
    `- [MCP for Codex, Claude Code and WorkBuddy](${repo}/tree/main/agent): 只读工具与命令行 / read-only tools, CLI and data format`,
    ...(HOSTED.live ? [
      `- [Online MCP server](${HOSTED.mcp}): 免登录的在线 MCP，地址直接填进支持远程 MCP 的工具 / remote MCP server (Streamable HTTP), no sign-in`,
      `- [URL interface](${HOSTED.api}): 用网址直接查询，如 ${HOSTED.example} ；OpenAPI: ${HOSTED.openapi} / query by URL, no key`,
    ] : []),
    `- [FinPaperRadar manifest (JSON)](${origin}/arxiv-data/manifest.json): 论文数、更新时间和各数据文件的位置 / paper count, update time and where each data file is`,
    ...(hfDataset ? [`- [FinPaperRadar on Hugging Face](https://huggingface.co/datasets/${hfDataset}): 完整数据集 / the full dataset`] : []),
    `- [Data releases on GitHub](${repo}/releases/tag/radar-data): 数据下载镜像 / download mirror`,
    `- [Source code](${repo}): 网站和流水线的源码 / site and pipeline source`,
  ]
  return `# AI+金融开放平台 · AI + Finance Open Platform

曾用名「AI+金融与量化研究资源站」「量化研究入门与AI+金融」，2026 年 12 月改用现名。Formerly named AI + Finance & Quant Research Resources, and before that 量化研究入门 (Introduction to Quantitative Finance); the GitHub repository keeps the last name.

${radarLine(facts).map((line) => `> ${line}`).join('\n')}

The site also has daily AI × finance news, a library of research reports, papers and open-source projects, notes on research methods, and hands-on quant lectures. 网站还有 AI × 金融要闻、资料库（研报、论文和开源项目），以及和 AI 一起学的量化教程。
${radar ? `\n${fivePoints(radar)} FAQ: ${origin}${localizePath('/arxiv/faq', 'en')}\n` : ''}
FinPaperRadar 每篇论文有单独的页面 /arxiv/paper/<编号>/（arXiv 编号，其他来源如 nber-w34861），全部列在 sitemap.xml 里。Each FinPaperRadar paper has its own page at /en/arxiv/paper/<id>/ (the arXiv id, or e.g. nber-w34861 for other sources), listed in sitemap.xml once its English summary is written.

按研究方向和研究问题整理好的页面在 /arxiv/topic/ ：每个方向一页（/arxiv/topic/<id>/，如 llm-agent、asset-pricing、rl），每个研究问题一页（/arxiv/question/<id>/），含每周篇数、代表论文、有代码的论文、相关研报。每页另有 index.md 和 data.json。Each research direction has a page at /en/arxiv/topic/<id>/ and each research question at /en/arxiv/question/<id>/ (list: /en/arxiv/topic/): weekly counts, representative papers, papers with code, related reports; each also as index.md and data.json in the same folder.

## 网站栏目

${ROOT_PAGES.map((page) => link(origin, page)).join('\n')}

${llmsLocaleSections(origin)}## 数据 / Data

${data.join('\n')}

## 引用 / Citation

请使用上述主站网址，并注明湖南大学金融科技协会 Quant Group。论文观点请引用论文页面中的原始来源。
Please cite the URLs above and credit the Hunan University FinTech Association, Quant Group. For a paper's findings, cite the original paper.

Thank you to arXiv for use of its open access interoperability.
`
}

export function siteOrigin(value = 'https://quant.hfthnu.com') {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search || url.hash) throw new Error('SITE_URL must be an HTTP(S) origin without a base path')
  return url.origin
}
export function siteBase(value = '/Introduction-to-Quantitative-Finance/') {
  if (!/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(value)) throw new Error('SITE_BASE must start and end with /')
  return value
}
export function redirectPage(target, base, origin) {
  const local = base + target
  const canonical = `${origin}/${target}`
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>页面已移动</title><link rel="canonical" href="${canonical}"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=${local}"><script>location.replace(${JSON.stringify(local)} + location.search + location.hash)</script></head><body><p>页面已移动到 <a href="${local}">新位置</a>。</p></body></html>`
}
// Pages that show one item picked by the address (?f=, ?d=, ?m=): an empty frame until scripts
// run, noindex and out of the sitemap, but each library page links to about a thousand of them.
// noindex does not save the crawl (the page must be fetched to see it), robots.txt does.
const NOT_CRAWLED = ['/library/read', '/library/code', '/library/session']

/** robots.txt: everything but the library PDFs' copies (/files/, library_files.mjs) and the pages above. */
export function robotsText(origin) {
  const paths = ['/files/', ...LOCALES.flatMap((l) => NOT_CRAWLED.map((p) => localizePath(p, l.code)))]
  return `User-agent: *\nAllow: /\n${paths.map((p) => `Disallow: ${p}\n`).join('')}\nSitemap: ${origin}/sitemap.xml\n`
}

export function writeSeoFiles(outDir, base, origin, { facts: radar = null } = {}) {
  for (const [from, to] of Object.entries(LEGACY_ROUTES)) {
    const files = from.endsWith('/') ? [join(outDir, from, 'index.html')] : [join(outDir, `${from}.html`), join(outDir, from, 'index.html')]
    for (const file of files) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, redirectPage(to, base, origin)) }
  }
  writeFileSync(join(outDir, 'robots.txt'), robotsText(origin))
  writeFileSync(join(outDir, 'llms.txt'), llmsText(origin, { facts: radarFacts(outDir), hfDataset: (process.env.HF_DATASET_REPO || '').trim(), radar }))
}
