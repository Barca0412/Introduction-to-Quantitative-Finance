// The text of the agent page's showcase (AgentShowcase.vue): what changes once the site is
// connected, the 12-29 test, what was read in full, what an AI can do, research skills and the
// vote on what comes next. Kept apart from i18n/messages because most of it is tables and lists.
//
// Figures: the test numbers, the excerpt and the examples are as approved on 12-29
// (reports/agent-page-capabilities-20261229, eval/ and evidence/); do not round them up.
// Collection sizes written {name} are filled from the build's own data (COUNTS below says
// which); the number after each name is the 12-29 figure, used only where the build has none.

/** Collection sizes: where the build's number comes from (counts.* or stats.*), and the 12-29 figure. */
export const COUNTS = {
  papers: ['counts.papers', 1937],
  journals: ['counts.journal_papers', 2567],
  reports: ['counts.reports', 946],
  meetings: ['counts.meetings', 8186],
  csPapers: ['counts.cs_conference_papers', 1471],
  news: ['counts.news', 693],
  scholars: ['counts.scholars', 497],
  overseas: ['counts.overseas_research', 640],
  deals: ['counts.capital_deals', 1365],
  regulation: ['counts.regulation', 54],
  journalsRead: ['stats.journalsRead', 955],
  // Not counted by the build: papers with the experiment set-up taken apart, reports with code (12-29).
  studies: [null, 1552],
  reportsWithCode: [null, 68],
}
export const STRIP = ['papers', 'journals', 'reports', 'meetings', 'csPapers', 'news', 'scholars', 'overseas', 'deals', 'regulation']

/** The numbers to show, as formatted text: the build's where it has one, else the 12-29 figure. */
export function figures(data, format = String) {
  const out = {}
  for (const [name, [path, fallback]] of Object.entries(COUNTS)) {
    const live = path ? path.split('.').reduce((o, k) => o?.[k], data) : 0
    out[name] = format(Number.isInteger(live) && live > 0 ? live : fallback)
  }
  return out
}
export const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (all, name) => vars?.[name] ?? all)

// What the vote offers. The ids are what is counted (analytics event agent-vote); 'other' is last.
export const VOTE_IDS = ['report-code', 'factor-library', 'ashare-data', 'hosted-backtest', 'more-skills', 'other']
export const VOTE_MAX = 2

// Icons of the eight tasks, in order (24 × 24, stroked).
export const TASK_ICONS = [
  '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  '<path d="M4 6h16M4 12h10M4 18h7"/><circle cx="18" cy="16" r="3"/>',
  '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
  '<rect x="3" y="5" width="7" height="14" rx="1.5"/><rect x="14" y="5" width="7" height="14" rx="1.5"/>',
  '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
  '<path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/>',
  '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
]

export const SHOWCASE = {
  zh: {
    nums: ['一', '二', '三', '四', '五'],
    hero: {
      label: 'Agent 接入（MCP）', title: '把本站接进你的 AI',
      lead: '用 AI 查论文、对比卖方研报、追踪金融资讯，随时核对原文。',
      signIn: '登录后接入', signInNote: ['用邮箱登录，', '每人先送 1000 点'], choose: '选择 AI 工具',
    },
    strip: {
      papers: 'AI × 金融论文', journals: '金融学顶刊论文', reports: '卖方投研报告', meetings: '金融会议报告', csPapers: '计算机会议论文',
      news: 'AI × 金融资讯', scholars: '学者', overseas: '海外机构研究', deals: '融资与交易', regulation: '监管文件',
    },
    title: '连上以后有什么不一样',
    sub: '你的 AI（Claude、ChatGPT、Cursor 等）连上本站后，查的是我们读过、整理过的资料，每条都带原文链接。',
    test: {
      title: '实测：接本站 MCP，和让 AI 自己上网搜',
      lead: '12 月 29 日，GPT 和 DeepSeek 各答同一套 11 道题，一组只开联网搜索，一组登录后接本站 MCP。下面的数字只算 AI 真正调用了本站工具的题：DeepSeek 10 道，GPT 2 道。',
      big: [
        { k: '平均每道题用时', from: '69', to: '48 秒', d: '少 30%' },
        { k: '上网查的次数（搜索和打开网页）', from: '149', to: '91 次', d: '少 39%' },
      ],
      head: ['模型', '用时', '上网查'],
      rows: [
        { name: 'GPT', model: 'gpt-6.3-astra', n: '2 道题', time: '216 → 138 秒', web: '21 → 12 次' },
        { name: 'DeepSeek', model: 'V4.1-Flash', n: '10 道题', time: '609 → 436 秒', web: '128 → 79 次' },
      ],
      tnote: '两组都全部答对。',
      howLabel: '怎么测的',
      how: '11 道题取自本站收录的论文和会议，题目里不提本站。每题新开一次对话，要求给出处链接，答案逐篇对照原文核对。接了本站的那组少搜几轮，所以更快。',
      ex: {
        tag: '举个例子',
        q: '「AlphaEval」这个公式化 alpha 因子评估框架被哪个会议录用？它从哪几个维度评估 alpha？（DeepSeek 的两次回答）',
        webTitle: '只开联网搜索',
        web: '搜了 4 次，又打开 4 个网页，用时 16 秒。答出 KDD 2026（CCF-A），以及预测能力、时序稳定性、抗市场扰动、金融逻辑、多样性五个维度。',
        oursTitle: '接本站 MCP',
        ours: '先在本站找到这篇论文，取出整理好的条目，再上网核对 2 次，用时 9 秒。答案一样：KDD 2026，五个维度，并附 arXiv、ACM 和论文原文链接。',
        bottom: '两次都答对。接了本站，AI 少上网 6 次，快了将近一半。',
      },
      why: [
        ['网上搜不到', '12-17 用 30 道研究题试过，AI 自带的联网搜索一次都没搜到本站（0/30），前几条大多是 arXiv 原文页和财经新闻。'],
        ['标到页码', '样本、变量怎么度量、实验怎么设置，都标出在原文第几页，引用可以逐条核对。'],
        ['不瞎补', '论文没写的，返回「未写」，AI 不会拿常识去补。'],
        ['先短后长', '先返回每条的简短摘要，要细节再取全文整理，不用整页读网页。'],
      ],
    },
    deep: {
      title: '每一篇我们都拆开读过',
      lead: '网上能搜到的多是标题和摘要。我们把论文和报告读完，拆成 AI 能直接用的内容；论文没写的，逐项标「未写」。',
      unit: '篇', name: 'arXiv 和计算机会议论文拆了实验设置',
      items: ['股票池和数据，训练、测试怎么切', '预测什么，多久调一次仓', '对比了哪些基线，指标怎么算', '交易成本、滑点、幸存者偏差', '每一项标出原文页码，没写的标「未写」'],
      src: '摘录：AAAI 2026「Navigating the Alpha Jungle: An LLM-Powered MCTS Framework for Formulaic Alpha Factor Mining」，清华大学交叉信息研究院，被引 47 次',
      rows: [
        ['股票池', '沪深 300、中证 1000，分别测试；日频开高低收、成交量和 VWAP', '第 5 页'],
        ['训练和测试', '按时间切开：2011/01/01–2020/12/31 训练，2021/01/01–2024/11/30 测试', '第 5 页'],
        ['预测目标', '未来 10 日和 30 日收益，买卖按收盘价成交', '第 5 页'],
        ['对比基线', 'DSO、GP、AlphaGen、AlphaForge、CoT、ToT、FAMA', ''],
        ['交易成本', '只说换手反馈有助于降低交易成本，没有给费率', '第 6 页'],
        ['论文未写', '滑点、调仓频率、幸存者偏差、业绩基准、回看窗口长度；代码未公开', ''],
      ],
      tot: '指标是 IC、RankIC、年化超额收益和信息比率，回测在 Qlib 上做。AI 读这篇时，能直接说出哪些条件论文交代了、哪些没交代。',
      minis: [
        { n: 'journalsRead', unit: '篇', name: '顶刊论文读过全文', text: '样本和筛选步骤、每个变量怎么度量、数据来源，都标页码。', eg: '例：唐国豪等（2024，《管理科学学报》）用 89 个公司特征因子，分估值、投资、盈利等六类，取自国泰安数据库，第 5 页。' },
        { n: 'papers', unit: '篇', name: '论文都有要点和局限', text: '每篇有中英文的问题、方法、结果和局限；会议录用情况对照官方录用名单。', eg: '例：FaVOR 标为 EMNLP 2026 Findings 录用，代码在 GitHub。' },
        { n: 'reportsWithCode', unit: '份', name: '研报配了复现代码', text: '{reports} 份卖方投研报告里，{reportsWithCode} 份配了能拿到的复现代码，AI 直接给出代码链接。' },
        { n: 'news', unit: '条', name: '资讯合并了重复报道', text: '多家媒体报道同一件事，合成一条，保留全部来源；付费墙文章会标出来。' },
        { n: 'meetings', unit: '场', name: '会议报告逐场整理', text: '每场报告带作者、所在分会场和原议程链接，配中文概括。', eg: '例：AFA 2027「Factor Models, Machine Learning, and Asset Pricing」分会场的 3 篇报告。' },
      ],
    },
    tasks: {
      title: '能让 AI 帮你做什么',
      items: [
        ['从一个研究问题找论文', '把问题原话交给它，中英文关键词互相匹配'],
        ['按研究设计查顶刊', '按数据来源、变量、识别方法筛，再看样本、变量度量和识别步骤'],
        ['全站一起搜', '论文、研报、资讯、会议、学者、交易、监管一次查完'],
        ['读一篇、找相近、并排比', '一篇的要点和局限，相近论文，2 到 8 篇并排'],
        ['拿代码和数据链接', '作者公开的代码、模型和数据集'],
        ['梳理一个方向', '趋势、高频关键词、主要机构和作者、代表论文'],
        ['看最新', '某天之后各库新增了什么'],
        ['查会议议程', '按会议和关键词查分会场和报告'],
      ],
      points: ['登录就送 1000 点', '，用在上面这些查询上；余额在网站个人主页能看到。'],
    },
    skills: {
      title: '研究技能（Skills）',
      lead: '按你的研究方向，让 AI 照方法做事。技能分三层：先选技能包，每个包里是一项项研究任务，每项任务要用到几张方法卡。拿一条来说：',
      layers: [
        ['技能包', '量化投研', '一个研究方向，登录后按方向勾选。'],
        ['研究任务', '定价模型构建与比较', '一件完整的研究工作：要准备什么、按什么步骤做、做到什么程度算合格。'],
        ['方法卡', '做 GRS 联合检验', '出自 Gibbons、Ross、Shanken（1989）。自检办法：只有一个资产时，结果必须等于截距 t 值的平方。网上流传的一份代码算错了，卡里标明不要用。'],
      ],
      packs: '五个技能包',
      signIn: '登录并选择技能',
      foot: '研究技能正在做最后的核对，即将上线。上线后，你可以在个人主页按研究方向选用。',
    },
    vote: {
      title: '接下来做什么，你来定',
      head: '你最需要哪一块？',
      why: '我们想知道大家最需要哪一块，好决定先做哪个。投票不收费，也不算预订。最多选 2 项。',
      options: {
        'report-code': ['卖方研报复现代码库', '研报里的因子和策略，配好能跑的代码'],
        'factor-library': ['公开因子库', '常用因子的定义和历史取值'],
        'ashare-data': ['清洗好的 A 股行情和财务数据', '对齐了复权、停牌和财报发布日'],
        'hosted-backtest': ['在服务器上跑回测', '不用自己配环境'],
        'more-skills': ['更多研究方向的技能包', '比如事件研究、资产定价检验'],
        other: ['其他', '投完后在下面「告诉我们」里写下你想要的'],
      },
      submit: '投票',
      hint: '不登录也能投。',
      full: '已选满 2 项，其他选项变灰；取消一项可以换。不登录也能投。',
      thanks: '谢谢，已记下你的选择：{picks}。',
      again: '重新选择',
      sep: '、',
    },
    // While the new MCP service is held back (mcpSoon): what replaces the lines that say "sign in now".
    soon: {
      block: '新版 Agent 接入', blockText: '新版正在做上线前的检查。上线后需要登录，可查的资料更多，还能按研究方向选用研究技能。下面的当前版本现在照常可用。', stripLabel: '新版可查询的资料',
      title: '新版即将带来的功能', sub: '新版正在做上线前的测试，下面是它新增的内容。',
      testNote: '测试用的是即将上线的新版。',
      points: ['新版上线后，登录即送 1000 点', '，用在上面这些查询上。'],
      layer0: '一个研究方向，新版上线后按方向勾选。',
    },
  },
  en: {
    nums: ['1', '2', '3', '4', '5'],
    hero: {
      label: 'Agent Access (MCP)', title: 'Connect This Site to Your AI',
      lead: 'Ask your AI to find papers, compare sell-side research and follow finance news, with the source always one click away.',
      signIn: 'Sign in to connect', signInNote: ['Sign in with email. ', '1,000 points to start'], choose: 'Choose your AI tool',
    },
    strip: {
      papers: 'AI × Finance Papers', journals: 'Finance Journal Papers', reports: 'Sell-Side Research', meetings: 'Conference Talks', csPapers: 'Computer Science Conference Papers',
      news: 'AI × Finance News', scholars: 'Scholars', overseas: 'International Research', deals: 'Deals', regulation: 'Regulatory Documents',
    },
    title: 'What Changes Once Connected',
    sub: 'Once Claude, ChatGPT, Cursor or another AI tool is connected, it searches material we have read and organized. Every result links to the original.',
    test: {
      title: 'Tested: This Site’s MCP vs. Letting Your AI Search the Web',
      lead: 'On 29 December, GPT and DeepSeek each answered the same 11 questions, once with web search only and once signed in to this site’s MCP. The figures below count only the questions where the AI actually called this site’s tools: 10 for DeepSeek, 2 for GPT.',
      big: [
        { k: 'Average time per question', from: '69', to: '48 s', d: '30% faster' },
        { k: 'Web lookups (searches and pages opened)', from: '149', to: '91', d: '39% fewer' },
      ],
      head: ['Model', 'Time', 'Web lookups'],
      rows: [
        { name: 'GPT', model: 'gpt-6.3-astra', n: '2 questions', time: '216 → 138 s', web: '21 → 12' },
        { name: 'DeepSeek', model: 'V4.1-Flash', n: '10 questions', time: '609 → 436 s', web: '128 → 79' },
      ],
      tnote: 'Both setups answered every question correctly.',
      howLabel: 'How we tested',
      how: '11 questions drawn from the papers and conferences this site covers; none names this site. Each ran in a new chat with a request for source links, and every paper in an answer was checked against the original. Connected, the AI searched fewer rounds and finished sooner.',
      ex: {
        tag: 'Example',
        q: 'Which conference accepted AlphaEval, the evaluation framework for formulaic alpha factors, and on which dimensions does it evaluate an alpha? (DeepSeek, both runs)',
        webTitle: 'Web search only',
        web: '4 searches and 4 pages opened, in 16 seconds. It answered KDD 2026 and the five dimensions: predictive power, temporal stability, robustness to market perturbations, financial logic and diversity.',
        oursTitle: 'With this site’s MCP',
        ours: 'It found the paper on this site, pulled the organized entry, then made 2 web checks, in 9 seconds. Same answer, KDD 2026 and five dimensions, with arXiv, ACM and full-text links.',
        bottom: 'Both answers were right. Connected, the AI made 6 fewer web lookups and finished in about half the time.',
      },
      why: [
        ['Not on the open web', 'On 17 December, built-in web search found this site for none of 30 research questions (0/30). Top results were mostly arXiv pages and finance news.'],
        ['Page numbers', 'Samples, how variables are measured and how experiments are set up come with the page in the original, so citations can be checked.'],
        ['Nothing filled in', 'What a paper does not say comes back as “not stated”, so your AI does not guess.'],
        ['Short first', 'Each result starts as a short summary; your AI asks for the full breakdown only when it needs it.'],
      ],
    },
    deep: {
      title: 'Every Paper and Report, Read in Full',
      lead: 'The web mostly has titles and abstracts. We read the papers and reports in full and break them into parts your AI can use. What a paper does not say is marked “not stated”.',
      unit: '', name: 'arXiv and computer science conference papers: experiment setup',
      items: ['Stock universe, data, and how train and test are split', 'What is predicted and how often it rebalances', 'Baselines and how metrics are computed', 'Transaction costs, slippage, survivorship bias', 'Page numbers for each item; “not stated” where missing'],
      src: 'Excerpt: AAAI 2026, “Navigating the Alpha Jungle: An LLM-Powered MCTS Framework for Formulaic Alpha Factor Mining”, Tsinghua University IIIS, cited 47 times',
      rows: [
        ['Universe', 'CSI 300 and CSI 1000, tested separately; daily OHLC, volume and VWAP', 'p. 5'],
        ['Train and test', 'Split by time: 2011/01/01–2020/12/31 train, 2021/01/01–2024/11/30 test', 'p. 5'],
        ['Target', '10-day and 30-day returns; trades at the close', 'p. 5'],
        ['Baselines', 'DSO, GP, AlphaGen, AlphaForge, CoT, ToT, FAMA', ''],
        ['Costs', 'Says turnover feedback helps reduce costs; no fee rate given', 'p. 6'],
        ['Not stated', 'Slippage, rebalancing frequency, survivorship bias, benchmark, lookback window; no public code', ''],
      ],
      tot: 'Metrics are IC, RankIC, annualized excess return and information ratio, backtested on Qlib. Reading it, your AI can say which conditions the paper states and which it leaves out.',
      minis: [
        { n: 'journalsRead', unit: '', name: 'Journal papers read in full', text: 'Sample and filters, how each variable is measured and the data sources, all with page numbers.', eg: 'E.g. Tang et al. (2024, Journal of Management Sciences in China): 89 firm characteristics in six groups, from CSMAR, p. 5.' },
        { n: 'papers', unit: '', name: 'Papers with points and limits', text: 'Problem, method, result and limits in Chinese and English; acceptance checked against official lists.', eg: 'E.g. FaVOR: accepted to EMNLP 2026 Findings, code on GitHub.' },
        { n: 'reportsWithCode', unit: '', name: 'Reports with replication code', text: 'Of {reports} sell-side reports, {reportsWithCode} come with replication code your AI can link to.' },
        { n: 'news', unit: '', name: 'News without duplicates', text: 'Reports of the same event are merged into one item with every source kept; paywalls are marked.' },
        { n: 'meetings', unit: '', name: 'Talks, one by one', text: 'Each talk has its authors, session and a link to the official programme, with a Chinese summary.', eg: 'E.g. the 3 talks in the AFA 2027 session “Factor Models, Machine Learning, and Asset Pricing”.' },
      ],
    },
    tasks: {
      title: 'What Your AI Can Do with It',
      items: [
        ['Start from a question', 'Pass the question as written; Chinese and English terms match'],
        ['Search journals by design', 'Filter by data, variables and identification, then read the sample and steps'],
        ['Search the whole site', 'Papers, reports, news, talks, scholars, deals and regulation at once'],
        ['Read, find similar, compare', 'One paper’s points and limits, its neighbours, 2 to 8 side by side'],
        ['Get code and data links', 'Code, models and datasets the authors shared'],
        ['Map a topic', 'Trend, keywords, institutions, authors and key papers'],
        ['See what’s new', 'What each collection added since a date'],
        ['Search conference programmes', 'Sessions and talks by conference and keyword'],
      ],
      points: ['Sign in and get 1,000 points', ' for the searches above. Your balance is on your account page.'],
    },
    skills: {
      title: 'Research Skills',
      lead: 'Have your AI follow the methods of your field. Skills come in three layers: pick a skill pack; each pack holds research tasks; each task uses a few method cards. One example:',
      layers: [
        ['Skill pack', 'Quant research', 'A field. Choose packs after signing in.'],
        ['Research task', 'Building and comparing pricing models', 'A complete piece of research: what to prepare, which steps to follow and what counts as done.'],
        ['Method card', 'Running the GRS joint test', 'From Gibbons, Ross and Shanken (1989). Self-check: with one asset, the statistic must equal the squared t-value of the intercept. A widely shared piece of code gets it wrong; the card says not to use it.'],
      ],
      packs: 'Five skill packs',
      signIn: 'Sign in and choose skills',
      foot: 'Research skills are in final review and will be available soon. Once they are, you can choose them by research area on your account page.',
    },
    vote: {
      title: 'Help Us Choose What Comes Next',
      head: 'What would you use most?',
      why: 'We want to know what matters most to you, so we know what to build first. Voting costs nothing and is not a pre-order. Pick up to 2.',
      options: {
        'report-code': ['Replication code for sell-side research', 'Factors and strategies from the reports, with code that runs'],
        'factor-library': ['An open factor library', 'Definitions and history of common factors'],
        'ashare-data': ['Clean A-share prices and financials', 'Aligned for adjustments, suspensions and filing dates'],
        'hosted-backtest': ['Run backtests on our servers', 'No environment to set up'],
        'more-skills': ['More research skill packs', 'Such as event studies and asset pricing tests'],
        other: ['Something else', 'After voting, tell us what under “Tell us” below'],
      },
      submit: 'Vote',
      hint: 'No sign-in needed.',
      full: '2 picked. Unpick one to change. No sign-in needed.',
      thanks: 'Thanks. We noted your picks: {picks}.',
      again: 'Choose again',
      sep: ', ',
    },
    soon: {
      block: 'New Agent Connection', blockText: 'The new version is in final testing. It adds sign-in, broader search coverage and research skills you can choose by field. The current version below continues to work as usual.', stripLabel: 'What the new version searches',
      title: 'Upcoming Features', sub: 'Stay tuned. The new version is in final testing; here is what it adds.',
      testNote: ' The test used the upcoming version.',
      points: ['After launch, signing in gives you 1,000 points', ' for the searches above.'],
      layer0: 'A field. Choose packs after launch.',
    },
  },
}
