import { HOSTED } from '../../docs/.vitepress/theme/components/agent/access.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { LEGACY_ROUTES } from './routes.mjs'
import { LOCALES, localizePath } from '../../docs/.vitepress/locales.mjs'
import { fivePoints, feedPath } from '../../docs/.vitepress/theme/components/radar/radarFacts.mjs'
import { newsFeedPath, newsIndexed } from '../../docs/.vitepress/theme/components/news/newsText.mjs'

// llms.txt (https://llmstxt.org): what the site is, its pages grouped as the header groups them
// (docs/.vitepress/theme/sections.mjs: research, capital & industry, news, atlas, open source & data,
// agents, then about), one line each, the radar's data files, and how to cite. Each non-root language
// has its own section; a language without an entry here is left out of llms.txt until it is written.
// `lectures` are the published lectures ({ title, titleEn }), read from docs/tutorials/ by config.ts.
const lectureLine = (lectures, code) => {
  if (!lectures.length) return code === 'zh' ? '和 AI 一起做的 A 股量化实战讲义' : 'Hands-on China A-share lectures done with AI'
  return code === 'zh'
    ? `${lectures.length} 篇和 AI 一起做的 A 股量化实战讲义：${lectures.map((l) => l.title).join('；')}`
    : `${lectures.length} hands-on China A-share ${lectures.length > 1 ? 'lectures' : 'lecture'} in Chinese, done with AI: ${lectures.map((l) => l.titleEn || l.title).join('; ')}`
}
const ROOT_GROUPS = (lectures) => [
  ['研究', [
    ['研究总览', '/research/', '研究栏目的入口：学术（论文雷达、期刊、会议论文、学者名录）和业界（卖方投研报告、海外机构研究）六块，各附数量和直达链接'],
    ['AI × 金融论文雷达 FinPaperRadar', '/arxiv/', '每天从 arXiv、NBER 工作论文和顶会里挑出用 AI 方法研究金融问题的论文，写中文总结，按领域、任务和方法分类'],
    ['FinPaperRadar 论文列表', '/arxiv/papers', '按领域、任务、方法和关键词筛选论文'],
    ['FinPaperRadar 论文按月份', '/arxiv/archive/', '全部论文按月份分页列出，每篇附一句话总结和单独页面的链接'],
    ['FinPaperRadar 说明与数据下载', '/arxiv/about', '选文标准、数据来源、下载与引用方式'],
    ['金融经济期刊与工作论文', '/library/papers', '海外金融、经济学顶刊 2025 年 12 月以来和国内期刊 2023 年 10 月以来的新论文，收进来后一直保留，每篇有中文概括、原文摘要和单独页面；另有按主题整理的精选论文'],
    ['会议论文', '/library/conferences', '金融学会议（AFA、CICF、EFA 等）议程中的论文，以及 NeurIPS、ICML、KDD、ACL、ICAIF 等计算机会议里研究金融问题的论文'],
    ['学者名录', '/library/scholars', 'NBER 四个研究项目的学者，以及发表过 AI × 金融论文的计算机学者和经济学者，附机构与工作论文链接'],
    ['卖方投研报告', '/library/', '国内卖方机构的金融工程与投研报告，可按机构、系列、时间筛选，在线阅读，部分附复现代码'],
    ['海外机构研究', '/library/overseas', 'AQR、Robeco、Man Institute、MSCI 等海外机构和学术数据库公开的量化研究入口，附一句话说明'],
  ]],
  ['资本与产业', [
    ['融资与交易', '/capital/', 'AI × 金融公司的股权融资、并购、上市、战略投资和 AI 专项基金，按季度、方向和地区统计，每笔附公告原文链接和核对日期'],
    ['产业专题', '/industry/', '做金融 AI 的科技企业与金融机构、实验室与行业人物、金融 AI 应用及其证据类型、智能体支付协议对照和样本指标，每条附原始出处'],
  ]],
  ['资讯', [
    // The news page is listed once its trial run is over (newsText.mjs).
    ...(newsIndexed('zh') ? [['AI × 金融资讯', '/news/', '每天收集监管、央行、金融机构、AI 公司和融资方面的 AI × 金融新闻，每个事件一句话概括附原文链接，每周一期']] : []),
    ['监管原文与时间线', '/regulation/', '各地金融监管机构关于人工智能的原文，按议题串成时间线，标出约束力、生效日和征求意见截止日，附原文链接和核对日期'],
    ['会议征稿与竞赛', '/events/', '金融学、计算机和 AI × 金融方向的会议、研讨会与竞赛的截稿、报名和会期，取自主办方官网并写明核对日期，可订阅 .ics 日历'],
  ]],
  ['全景图', [
    ['AI × 金融全景图', '/atlas/', '四张图：五条研究路线的演进、按业务环节与板块划分的金融业务地图、2020 年以来的研究关系图、GitHub 星标数与年均被引次数构成的影响力分布；数据公开下载'],
  ]],
  ['开源与数据', [
    ['开源与数据总览', '/open/', '开源项目、卖方报告复现代码、数据源、因子目录和教程的入口'],
    ['开源项目', '/library/opensource', '精选的量化开源项目：多因子框架、回测引擎、因子挖掘、组合优化、数据接口等，每项一句推荐理由'],
    ['教程与方法笔记', '/tutorials/', lectureLine(lectures, 'zh')],
    ['研究方法笔记', '/resources/method-framework', '多因子研究流程的方法笔记：数据、因子、回测、组合优化、投资者情绪'],
  ]],
  ['Agent 接入', [
    ['Agent 接入', '/agent/', '把本站接进 DeepSeek Harness、Claude、ChatGPT、Codex 等 AI 工具，免费免登录查论文、卖方投研报告、资讯和会议报告'],
  ]],
  ['关于', [
    ['首页', '/', '网站做什么、给谁用，以及各栏目入口'],
    ['投稿与联系', '/contact', '推荐资源、投稿和合作的方式'],
    ['关于与引用', '/about', '谁在维护、内容授权、如何引用本项目和数据集'],
  ]],
]
export const LLMS_SECTIONS = {
  en: {
    heading: 'English version',
    intro: 'The same site in English, with English summaries of the papers and an English weekly digest; the lectures are in Chinese. When citing, use these URLs and credit the Hunan University FinTech Association, Quant Group.',
    groups: (lectures) => [
      ['Research', [
        ['Research overview', '/research/', 'Where the research collections start: academic (FinPaperRadar, journals, conference papers, scholars) and industry (sell-side research, international research), with counts and direct links'],
        ['FinPaperRadar: AI × Finance Paper Radar', '/arxiv/', 'A daily selection of AI-in-finance papers from arXiv, NBER working papers and top conferences, classified by finance area, task and method'],
        ['FinPaperRadar paper list', '/arxiv/papers', 'Filter the papers by area, task, method and keyword'],
        ['FinPaperRadar papers by month', '/arxiv/archive/', 'Every paper, month by month, with a one-line summary and a link to its own page'],
        ['FinPaperRadar trends', '/arxiv/trends', 'How the topics and methods change week by week'],
        ['FinPaperRadar people and institutions', '/arxiv/people', 'The institutions and authors with the most papers'],
        ['About FinPaperRadar and its dataset', '/arxiv/about', 'Selection criteria, data sources, download and citation'],
        ['FinPaperRadar FAQ', '/arxiv/faq', 'Is there a daily digest of AI-in-finance papers, how papers are selected, update frequency, RSS and data, citation'],
        ['FinPaperRadar weekly digests', '/arxiv/weekly/', "One page per week with that week's core papers and their English summaries"],
        ['Finance & economics journals', '/library/papers', 'New papers from leading international finance and economics journals since December 2025 and from Chinese journals since October 2023, kept once added, each with a summary, the abstract and its own page; plus selected papers by topic'],
        ['Conference papers', '/library/conferences', 'Papers on the programs of finance conferences (AFA, CICF, EFA and others) and finance papers at computer-science conferences such as NeurIPS, ICML, KDD, ACL and ICAIF'],
        ['Scholar directory', '/library/scholars', 'Members of four NBER programs and computer scientists and economists with AI × finance papers, with affiliations and links to their working papers'],
        ['Sell-side research reports', '/library/', 'Quantitative research from Chinese sell-side firms (filter by firm, series and date; read online), some with replication code'],
        ['International research', '/library/overseas', 'Free quant research from asset managers, banks and research libraries such as AQR, Robeco and MSCI, with a one-line note on each'],
      ]],
      ['Capital & Industry', [
        ['Deals & funding', '/capital/', 'Equity rounds, acquisitions, IPOs, strategic investments and AI funds of AI × finance companies, by quarter, area and region, each linked to the announcement and dated when checked'],
        ['Industry topics', '/industry/', 'Companies and financial institutions working on AI in finance, labs and people, applications marked by the kind of evidence, agentic payment protocols compared, and sample indicators, each with its source'],
      ]],
      ['News', [
        ...(newsIndexed('en') ? [['AI in finance news', '/news/', 'AI-in-finance news from regulators, central banks, financial firms, AI companies and the press, one line each with links to the original reports; one issue per week']] : []),
        ['Regulatory sources & timeline', '/regulation/', 'Financial regulators’ original documents on AI, linked into timelines by topic, with how binding each is, effective dates, comment deadlines, the official link and the date checked'],
        ['Calls for papers & competitions', '/events/', 'Paper deadlines, registration and event dates of conferences, workshops and competitions in finance, computer science and AI × finance, from the organizers’ websites with the date checked; .ics calendar'],
      ]],
      ['Atlas', [
        ['AI × Finance Atlas', '/atlas/', 'Four figures: the lineage of five lines of research, a business map by stage and segment, a research map of papers since 2020, and impact by GitHub stars and citations per year; open data'],
      ]],
      ['Open Source & Data', [
        ['Open source & data overview', '/open/', 'Where the open-source projects, replication code for sell-side reports, data sources, the factor catalog and the tutorials start'],
        ['Open-source projects', '/library/opensource', 'Selected open-source quant projects: multi-factor frameworks, backtesting engines, factor mining, portfolio optimization, data APIs and more, each with a one-line reason to use it'],
        ['Tutorials & method notes', '/tutorials/', lectureLine(lectures, 'en')],
        ['Research method notes', '/resources/method-framework', 'Notes on the multi-factor research workflow: data, factors, backtesting, portfolio optimization, investor sentiment'],
      ]],
      ['Agents', [
        ['Agent access', '/agent/', 'Connect this site to DeepSeek Harness, Claude, ChatGPT, Codex and other AI tools to search papers, sell-side research, news and conference talks, free and without sign-in'],
      ]],
      ['About', [
        ['Home', '/', 'What the site is for and where each section is'],
        ['Contribute and contact', '/contact', 'How to suggest resources, contribute or get in touch'],
        ['About and citation', '/about', 'Who maintains the site, licenses, and how to cite the project and the dataset'],
      ]],
    ],
  },
}
const link = (origin, [name, path, note], code) => `- [${name}](${origin}${code ? localizePath(path, code) : path})${note ? `: ${note}` : ''}`
const groupsText = (origin, groups, code) => groups.filter(([, pages]) => pages.length)
  .map(([heading, pages]) => `### ${heading}\n\n${pages.map((page) => link(origin, page, code)).join('\n')}`).join('\n\n')
export function llmsLocaleSections(origin, lectures = []) {
  return LOCALES.filter((l) => l.prefix && LLMS_SECTIONS[l.code]).map((l) => {
    const x = LLMS_SECTIONS[l.code]
    return `## ${x.heading}\n\n${x.intro}\n\n${groupsText(origin, x.groups(lectures), l.code)}\n\n`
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
export function llmsText(origin, { facts = null, hfDataset = '', radar = null, lectures = [] } = {}) {
  const repo = 'https://github.com/Barca0412/Introduction-to-Quantitative-Finance'
  const data = [
    `- [FinPaperRadar RSS (English)](${origin}${feedPath('en')}): 最新论文 / the newest papers, with English summaries`,
    `- [FinPaperRadar RSS (中文)](${origin}${feedPath('zh')}): 最新论文，附中文总结 / the newest papers, with Chinese summaries`,
    ...LOCALES.filter((l) => newsIndexed(l.code)).map((l) => `- [AI × 金融资讯 RSS (${l.code === 'zh' ? '中文' : 'English'})](${origin}${newsFeedPath(l.code)}): 最新的 AI × 金融新闻 / the newest AI-in-finance news`),
    `- [Agent data catalog v1 (JSON)](${origin}/data/v1/catalog.json): 论文、会议议程、研报与资讯 / papers, meetings, reports and news with counts, timestamps and SHA-256 hashes`,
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
  return `# AI+金融与量化研究资源站 · AI + Finance & Quant Research Resources

原名「量化研究入门与AI+金融」，2026 年 12 月更名。Formerly named 量化研究入门 (Introduction to Quantitative Finance); the GitHub repository keeps that name.

${radarLine(facts).map((line) => `> ${line}`).join('\n')}

The site also covers finance and economics journals, conference papers, sell-side research, AI × finance funding and industry, news and regulation, open-source quant projects and hands-on quant lectures, maintained by the Hunan University FinTech Association, Quant Group. 网站还整理了金融经济期刊与会议论文、卖方投研报告、AI × 金融的融资与产业、资讯与监管、量化开源项目和量化研究教程，由湖南大学金融科技协会 Quant Group 维护。
${radar ? `\n${fivePoints(radar)} FAQ: ${origin}${localizePath('/arxiv/faq', 'en')}\n` : ''}
FinPaperRadar 每篇论文有单独的页面 /arxiv/paper/<编号>/（arXiv 编号，其他来源如 nber-w34861），全部列在 sitemap.xml 里。Each FinPaperRadar paper has its own page at /en/arxiv/paper/<id>/ (the arXiv id, or e.g. nber-w34861 for other sources), listed in sitemap.xml once its English summary is written.

期刊论文、顶会论文和期刊作者也各有单独的页面：期刊论文 /library/paper/<slug>/（海外期刊从 2025 年 12 月起，国内期刊从 2023 年 10 月起，收进来后一直保留），顶会论文 /paper/<slug>/，国内期刊发文 3 篇及以上的作者 /library/author/<id>/；英文版在 /en/ 下，都列在 sitemap.xml 里。Journal papers (/en/library/paper/<slug>/; international journals since December 2025, Chinese journals since October 2023, kept once added), top-conference papers (/en/paper/<slug>/) and authors with three or more papers in the Chinese journals (/en/library/author/<id>/) have pages of their own too, listed in sitemap.xml.

按研究方向和研究问题整理好的页面在 /arxiv/topic/ ：每个方向一页（/arxiv/topic/<id>/，如 llm-agent、asset-pricing、rl），每个研究问题一页（/arxiv/question/<id>/），含每周篇数、代表论文、有代码的论文、相关研报。每页另有 index.md 和 data.json。Each research direction has a page at /en/arxiv/topic/<id>/ and each research question at /en/arxiv/question/<id>/ (list: /en/arxiv/topic/): weekly counts, representative papers, papers with code, related reports; each also as index.md and data.json in the same folder.

## 网站栏目

${groupsText(origin, ROOT_GROUPS(lectures))}

${llmsLocaleSections(origin, lectures)}## 数据 / Data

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

export function writeSeoFiles(outDir, base, origin, { facts: radar = null, lectures = [] } = {}) {
  for (const [from, to] of Object.entries(LEGACY_ROUTES)) {
    const files = from.endsWith('/') ? [join(outDir, from, 'index.html')] : [join(outDir, `${from}.html`), join(outDir, from, 'index.html')]
    for (const file of files) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, redirectPage(to, base, origin)) }
  }
  writeFileSync(join(outDir, 'robots.txt'), robotsText(origin))
  writeFileSync(join(outDir, 'llms.txt'), llmsText(origin, { facts: radarFacts(outDir), hfDataset: (process.env.HF_DATASET_REPO || '').trim(), radar, lectures }))
}
