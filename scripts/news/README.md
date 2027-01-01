# AI × 金融资讯（资讯页 /news/ 的数据）

每天抓一次信源，大模型判断每条新闻和 AI × 金融的相关度，写中英文各一句概括，然后生成资讯页的数据。网站构建时读这份数据，生成 `/news/`（最近 7 天）、每周一期 `/news/<年>-w<周>/` 和 RSS，英文在 `/en/news/`。

| 步骤 | 命令 | 产出 |
|---|---|---|
| 取回已有数据 | `python -m scripts.news.release restore` | 从数据包 `news-data` 下载到 `data/news/`（放在哪见 `scripts/data_packages.md`） |
| 每天采集 | `python -m scripts.news.collect [--days 8]` | `data/news/items.json`，运行记录 `data/news/collect_log.jsonl` |
| 每天打分 | `python -m scripts.news.enrich`（要 `LLM_API_KEY`） | 每条加上相关度、类型、金融领域、中英文一句话概括、事件键 |
| 页面数据 | `python -m scripts.news.site_data [--no-llm]` | `data/news/site.json`（网站读它），`data/news/merges.json`（每期合并了哪些重复的事），`data/news/picks.json`（每期的本周要闻），`data/news/ids.json`（每个事件单独页的编号） |
| 对照 LLMQuant | `python -m scripts.news.benchmark [--days 14] [--no-llm]` | 一张表：LLMQuant 最近的文章我们有没有覆盖、它用了哪些我们没有的信源（只做内部检查，不上网站） |
| 测试 | `python3 -m unittest scripts.news.tests.test_news -v`；`npm run test:site` | |

每天的 GitHub Actions 是 `.github/workflows/news-daily.yml`：采集、打分、生成页面数据，存回 Release `news-data`，再调用 `deploy-site.yml` 部署。服务器每天北京时间 10:40 触发它（`scripts/site/trigger/README.md`），GitHub 自带定时作备用，同一天只跑一次。数据不提交进仓库。

## 规则

- 信源在 `sources.yaml`（53 个，分六组：监管与央行、金融机构、量化机构与量化媒体、AI 公司、国内媒体、海外媒体），加减信源只改这个文件。付费墙的信源标 `paywall: true`，页面上显示"付费"。抓法有 RSS、站点地图、网站自己的列表接口、网页列表和无头浏览器（只有财联社用）。每个信源每天只请求一次；只取标题、日期、摘要和链接，不转载正文。
- 每条先过关键词预筛（`gate`），通过的才交给大模型。关键词很粗，只用来省调用，收不收由大模型判断（相关度 2 以上才收）。
- 类型有五种：监管与央行、金融机构落地、AI 公司与金融产品、融资与资本市场、研究与报告（`enrich.py` 的 `KINDS`）。
- 中英文概括里的每个数字都必须出现在原文的标题或摘要里，否则退回重写。换了单位或写法的同一个数也算：亿/万和 billion/million/thousand、$900m 和 9 亿、5 万和 50,000、月份名和月份数字、第四季度和 Q4（`source_number_set`）。
- 原文只是转述、认为或传闻（据报道、据悉、知情人士、当局认为、reportedly、Bloomberg reports 等）时，中英文概括都必须保留出处或语气（据……报道、……认为、reportedly、X says），不能写成定论，否则退回重写（`check_attribution`）。
- 同一件事多家报道时合成一条，官方来源（监管、金融机构、AI 公司）排在媒体前面。每条单独打分时，大模型给同一件事起的事件键常常不一样，所以生成页面数据前每周再合并一遍（`dedup.py`）：大模型读这一周的全部事件（每件一行），返回哪些是同一件事，只返回编号；编号不存在、一个编号出现两次、日期相差超过 3 天的组都会丢掉。之后每组再单独复核一次，只留下确实是同一件事的编号，把只是相关的事拆开（第一次真跑时把"Anthropic 涨 8%"和"Anthropic 加入纳斯达克 100"合在了一起）。没有大模型时，只合并 2 天内概括几乎一样的。一期结束后合并结果固定下来。
- 本周要闻（每期 1–5 件）由大模型从得分最高的 15 件里挑，只返回编号，不写字（`picks.py`）；一期结束后挑选结果固定下来。没有大模型时按固定规则挑（重要度 3 的）。

## 单条资讯页

每个事件有自己的一页：`/news/item/<编号>/`，英文 `/en/news/item/<编号>/`（`scripts/site/news_pages.mjs` 的 `newsItemRoutes`）。

- 编号是「日期-事件键」，比如 `2026-12-16-bank-of-canada-ai-financing-vulnerabilities`。第一次发布时定下，记在 `data/news/ids.json`（按事件里每篇报道记），以后这件事又合并进新报道、换了领头的报道或日期提前，编号都不变。两个事件合并后保留先有的编号，另一个编号的页面跳转过去（`site.json` 的 `redirects`）；拆开时，拆出去的那部分拿回它原来的编号。同一个事件键隔周再出现时日期不同，编号不会重复；万一撞上，后来的加 `-2`。
- 页面上醒目的那块是「最原始的来源」：同一事件的链接按「机构自己的发布在前，其余按发布时间」排，第一条是机构原文就标「机构原文」（`origin: official`），否则标「最早的报道」（`origin: earliest`），只说它是我们收到的最早一篇。
- 相关资讯和相关论文在构建前算好（`scripts/site/news_related.mjs`，写 `data/news/related.json`）：用论文雷达同一个句向量模型，比较资讯英文概括和论文的向量。相关论文只取核心论文（相关度 3）。

## 对照 LLMQuant

目标是我们的信源覆盖 LLMQuant（llmquant.substack.com）取材的所有信源，不是转载他们的内容。`benchmark.py` 每天读他们最近 14 天的文章（只用 RSS 里的标题和公开开头），判断每篇讲的是论文、新闻、机构还是自家产品，用了哪些媒体或网站，再核对：论文在不在论文雷达里，新闻我们前后 3 天有没有收集到，它用的媒体在不在 `sources.yaml` 里。结果写进每天任务的运行摘要；缺的信源要人工判断能不能加。

## 新信源先试跑

新加的信源先在 `sources.yaml` 里写 `trial: <开始日期>`：照常抓取、预筛、打分（打分名额不够时排在其他信源后面），但网站上不出现，也不算进页面上的信源数。每天任务的运行摘要里有一张试跑表（`python -m scripts.news.trial`）：每个信源抓取成功和失败几次、抓到多少条、过预筛多少、判定相关多少，把它放回去会新增几件事、给已有的事多几条报道、有几件会多出机构原文，并举两件新增的事做例子。同一件事按事件键和固定规则合并，不再问大模型，所以是近似值。

试跑满 7 天，表下面会提示可以定去留。留下的把 `trial` 改成 `added: <转正日期>`，网站只显示这天及以后的条目，免得已经定稿的旧周里突然冒出新事件；不留的整条删掉。

## 下架和试运行

- 要下架某条：把事件键或原文链接写进 `data/news/hidden.yaml` 的 `keys` / `urls`。
- 大模型把两件事合错了：在同一个文件的 `keep_apart` 里写一行，列出不该合在一起的报道（原文链接或事件键），它们会分开显示；删掉这一行，原来的合并就恢复。一期结束后固定下来的合并也照样拆开。
- 改了这个文件并合并到 main，`news-daily.yml` 会以"只重建"方式运行：不采集、不打分、不调用大模型，用已有数据和新清单重建资讯页并部署，几分钟生效；这次运行不算当天的采集。
- 上线开关在 `docs/.vitepress/theme/components/news/newsText.mjs`（2026-12-05 起 `NEWS_LIVE = true`）。改成 `false` 时页面照常构建、可以直接打开审阅，但不进顶部导航、sitemap 和 llms.txt，全部 noindex。英文页另有 `NEWS_EN_INDEXED`，英文概括核对一段时间后再打开。

## 其他

`weekly.py`、`research.py`、`check.py` 是之前给邮件周报起草用的（资讯 + 本周论文），现在没有接进任何工作流，留着给以后发邮件周报用。
