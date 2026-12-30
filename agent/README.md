# 用 Agent 查询金融研究数据

在 [Agent 接入页](https://quant.hfthnu.com/agent/) 换一个关键词，点击「复制提问指令」，粘贴到 Codex、Claude Code 或 WorkBuddy 的对话框。页面和 MCP 使用相同的关键词匹配逻辑。页面上的试搜只分组显示[卖方投研报告](https://quant.hfthnu.com/library/)、[金融资讯](https://quant.hfthnu.com/news/)、[论文雷达](https://quant.hfthnu.com/arxiv/papers)和[金融会议议程](https://quant.hfthnu.com/library/conferences)四类；接入 MCP 后还能查网站其他栏目：[顶刊论文](https://quant.hfthnu.com/library/papers)、会议与期刊论文库、计算机会议论文、[学者名录](https://quant.hfthnu.com/library/scholars)和学者论文、[海外机构研究](https://quant.hfthnu.com/library/overseas)、[融资与交易](https://quant.hfthnu.com/capital/)、[监管原文](https://quant.hfthnu.com/regulation/)、[会议征稿与竞赛](https://quant.hfthnu.com/events/)、[产业专题](https://quant.hfthnu.com/industry/)、卖方报告复现代码目录、[开源项目](https://quant.hfthnu.com/library/opensource)和[全景图](https://quant.hfthnu.com/atlas/)里程碑。

直接提问优先使用已配置的工具。未连接 MCP 时，Agent 需要能联网并运行脚本才能直接读取分片。在页面中选择「接入 MCP」可以复制特定客户端的配置说明。MCP 服务运行在本机，通过标准输入输出（stdio）通信。它只读公开数据，无需站点账号或模型密钥。

> 用 search_research 搜索 ETF，每个库给我三条结果，附日期和原始来源。用 get_record 查第一篇研报有没有复现代码，再查第一条资讯有哪些报道。

## 先试一次

需要 Node.js 20 或更高版本。已有仓库可以直接从 `npm ci` 开始。以下命令适用于 macOS 或 Linux，稀疏检出会跳过 PDF 资料库。

```sh
git clone --depth 1 --filter=blob:none --sparse https://github.com/Barca0412/Introduction-to-Quantitative-Finance.git
cd Introduction-to-Quantitative-Finance
git sparse-checkout set agent scripts/site docs/.vitepress
npm ci --prefix agent --ignore-scripts
node agent/server.mjs call search_research '{"q":"ETF","limit":3}'
```

Agent 独立安装依赖，站点构建无需安装 MCP SDK。下面的示例都从仓库根目录运行。

## 连接客户端

选择你使用的客户端即可。保留本地目录，移动后需要更新路径。

**[Codex](https://developers.openai.com/codex/mcp/)**

```sh
codex mcp add ai-finance-open-platform -- "$(command -v node)" "$PWD/agent/server.mjs"
codex mcp get ai-finance-open-platform
```

**[Claude Code](https://code.claude.com/docs/en/mcp)**

```sh
claude mcp add --transport stdio ai-finance-open-platform -- "$(command -v node)" "$PWD/agent/server.mjs"
claude mcp get ai-finance-open-platform
```

**[WorkBuddy](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide) 或支持 `mcpServers` 的客户端**

运行 `node agent/server.mjs config`，得到含本机绝对路径的 JSON。WorkBuddy 进入「插件 → MCP 服务器 → 配置 MCP」，将 `ai-finance-open-platform` 这一项合并到已有的 `mcpServers` 下。也可以使用项目的 `.workbuddy/mcp.json` 或 Claude Code 的 `.mcp.json`。不要把本机路径提交到仓库。

连接后先让 Agent 调用 `list_datasets`，确认每个库的覆盖日期和筛选值。支持 MCP 资源的客户端还可以读取 `finpaperradar://catalog`。

## 只读工具

| 工具 | 用法 |
|---|---|
| `list_datasets` | 查看条数、生成时间、日期范围、可用的来源、状态、金融领域、研究方法和会议 ID。缺失的数据集会标记为 `unavailable`。 |
| `search_research` | 跨库查询，默认查全部库。用 `datasets` 只查其中几个（库名见 `list_datasets`）更省 token。每库单独分页；不指定库时 `limit` 默认 2，指定库或用研报、资讯筛选时默认 3，上限 10，填更大的数按 10 返回。 |
| `get_record` | 传入结果组的 `dataset` 和该记录的 `id`，查看公开信息，包括可用的研报复现代码链接、事件的全部保留来源、一笔交易的投资方或一场征稿的各个截止日。读过全文的顶刊论文很长，用 `get_journal_paper`。 |
| `search_journal_papers` | 按本站整理的结构化字段查顶刊论文：`data_source`（数据来源，如 中国工业企业数据库、CSMAR、CRSP）、`variable`（变量名或度量方式）、`identification`（识别方法，如 双重差分、工具变量、断点回归）、`theory`（理论），也可用 `q`、`journal`、标签和日期筛选。每条结果给出本站概括、标签、数据说明；读过全文的还给数据来源、样本期和基准与识别步骤，并说明是哪部分命中的。结构化参数只在有这部分的论文里查，`scope` 写明这次查了多少篇（例如「本次只查了已结构化的 591 篇」），转述结果时要说明。 |
| `get_journal_paper` | 一篇顶刊论文的详细整理：样本、样本期、筛选步骤、每个变量和控制变量的度量与页码、数据来源、研究问题、理论、模型、假设、贡献和每一步分析。用 `parts`、`steps` 和 `lang` 只取需要的部分和一种语言。没有的部分是本站还没读，不能补。 |
| `search_papers` | 按 `q`、`author`、`venue`、`year_from`、`year_to`、`source`、`status`、`domain`、`method`、`core` 组合筛选，返回雷达页和原文地址。只查雷达；要某个会议的完整清单用 `discover_papers`。 |
| `get_paper` | 传入搜索结果的完整 `id`，例如 `nber:w34861`。查看中英文要点、局限和已有的会议或期刊信息。网站读过原文的论文（雷达上大部分 arXiv 论文和部分会议论文），还会在 `study` 里返回原文拆解：研究问题、任务的输入输出、数据、方法各部分、基线、指标、主要结果、消融、回测设置、贡献和局限，每项注明出自原文哪里；`has_study` 说明有没有。传 `lang`（`zh` 或 `en`）只要一种语言。 |
| `aggregate_papers` | 接受相同的论文筛选参数。用 `group_by` 指定 `source`、`status`、`month`、`method` 或 `domain`，统计全部匹配记录。 |
| `search_meetings` | 按 `conference`（如 `afa`）、`q` 和 `session`（分会场名里的词）查询金融会议议程。保留分会场、议程日期、作者展示名和原议程链接；返回的 `sessions` 列出各分会场有几场报告，`group_by: "session"` 一次按分会场给出全部报告（最多 600 场）。 |
| `discover_papers` | 研究问题的入口。传 `question`（用户原话，最多 4,000 字符）和 `keywords`（你从问题里提炼的搜索词）。中英文都能搜，“因子挖掘”会同时匹配 alpha mining。可加 `market`、`task`、`method`、`domain`、`has_code` 等筛选。问「某几个会议某年以来有哪些论文」这类汇总题时，加 `venue`（如 `KDD, NeurIPS, ACL`，逗号分隔，按整词匹配，ACL 不会匹配 NAACL）和 `year_from`：结果会并进本站全收的计算机会议里、还没进雷达的论文（`dataset` 为 `cs_conference_papers`，用 `get_record` 打开），`scope` 写明哪些会议是照官方论文集逐篇筛过的，`by_venue_year` 按会议和年份数全部命中，没读完时 `more` 写明还有几条、下一页的 `offset`。同一篇论文的 arXiv 和论文集两条记录合并成一条（另一个编号在 `same_paper`），已录用的排在同样匹配的预印本前面。读过全文的论文带 `has_study`、`universes`（数据的市场和股票池，附页码）和 `code`（`links` 只放作者自己的代码；作者发布的数据在 `data_links`，论文用到的他人代码和数据在 `third_party`，不算作者开源；状态写明给了作者代码链接、可向作者索取、说不公开，还是没给作者代码的链接）；`universe`（如 `中证1000, CSI 300`）按股票池筛，只能筛到读过全文的论文。每条结果说明是靠哪些词找到的，并返回 `task_id`，后续调用带上它。 |
| `related_papers` | 找和某篇论文最接近的论文，附共同的关键词、方法和市场。用网站已有的标题摘要向量，没有向量的论文按标签比较。 |
| （整届列出） | `discover_papers` 传 `venue` 和 `year`、不传 `keywords`，列出本站收的这个会议这一年的全部论文（`search_papers` 同样传 `venue`、`year`、不传 `q`，只列雷达里的）。每条只有题目、作者、会议、年份、arXiv 号或 DOI、官方链接和 `has_study`、`has_code` 两个标记；一次最多 50 条，按 `offset` 翻页，`cost` 写明按每 20 条 1 点计。`search_meetings` 的 `group_by: "session"` 也照这样计点。登录的账号每天能整届列出的次数有上限，默认 20 次，服务器上用 `FINPAPERRADAR_ROSTER_PER_DAY` 改（0 为不限）。 |
| （列表里有什么） | 所有列表只给公开信息、本站写的一段概括（整届列出时不给）和标记。读全文得到的股票池、区间、成本、结果，以及代码地址、顶刊的数据说明和分析步骤，都要用看单篇的工具拿：`get_paper`、`get_paper_code`、`get_record`、`get_journal_paper`。 |
| `request_quota` | 读者碰到上限时，AI 替他申请更多：整届列出的每日次数（`roster_per_day`）、点数（`points`）、看详情的每日篇数（`papers_per_day`）、批量数据或合作（`bulk_data`）。AI 必须先问读者为什么需要、大概要多少，把读者的话作为 `reason`（20–500 字）传进来，不能自己编；还要传用途 `purpose`，可带数量 `amount` 和截止日期 `until`。每一项第一次申请时当场临时多给一点（整届列出今天加 10 次、点数 200、看详情今天加 50 篇，批量数据不当场给），其余等平台人工审核，结果发到账号邮箱。同一项有申请在等审核时不能再提，每天最多 3 份。不扣点，要登录。上限报错和「快用完」的提示（`can_apply`）里会告诉 AI 可以申请。这个工具会写入记录，所以标为非只读，会先让用户确认的客户端会先问用户。 |
| `check_papers` | 传最多 20 个标题、DOI 或 arXiv 号，查本站有没有这些论文。本站有一份论文总目录（只供这个工具查，不对外提供整份）：整会筛过的 14 个计算机会议的全部论文、雷达抓过的全部 arXiv 论文、本站所收期刊的全部论文，以及本站所收金融会议（AFA、EFA、CICF、CFRC、中国金融学年会）议程上的每一场报告。每篇给出四种状态之一：`studied`（读过全文，用 `get_paper` 或 `get_record` 取内容）、`listed`（本站收录）、`screened`（看过，判为不属于 AI×金融）、`not_in_index`（目录里没有）。`scope` 写明目录覆盖哪些会议、期刊、arXiv 分类和年份，用来区分「本站漏了」和「超出本站范围」。标题有出入时按相近标题或简称（冒号前那段）匹配，并在 `check` 里提醒核对。可带 `question`（用户原话）。 |
| `report_gap` | 本站没有、AI 在别处找到的 AI×金融论文，用它报给本站：每篇写标题、链接、出处、年份和为什么相关，一次最多 10 篇，可带 `question`。只做记录，不扣点；报上来的论文如果其实本站有，返回里的 `already_on_site` 会指出来。 |
| （查不到时） | 任何工具查不到时，返回里有 `not_found`：本站没收录不等于不存在，并附上本站覆盖的范围；问到整会筛过的会议、但年份超出筛过的范围，`scope` 会写明。`search_research` 里有词一条都没命中时给 `terms_not_found` 和 `warning`；没有一条记录同时含全部词时也给 `warning`。`search_meetings` 没结果时给 `coverage`，列出本站有议程的各会议系列和年份；`search_journal_papers` 问到本站没收的期刊、或年份超出本站收录的范围时给 `coverage`，列出本站收的期刊和各自的年份；`discover_papers` 问到没整会筛过的会议时，`scope` 写明本站没有逐篇筛过，这里只有雷达碰巧收到的几篇。 |
| `get_paper_code` | 最多 10 篇论文的代码、模型、数据集链接。只有作者自己在摘要或备注里写的链接，没人验证过能不能跑；没有链接的论文会列出最接近的、有代码的论文。 |
| `topic_overview` | 一个研究方向的现成梳理：篇数和每周趋势、高频关键词、主要机构和作者、代表论文、有代码的论文、提到它的研报和即将召开的会议报告。不传 `topic` 时列出全部方向。 |
| `compare_papers` | 把 2 到 8 篇论文并排：类型、任务、市场、方法、发表状态、代码、要点。已经从正文提取过实验条件的论文会附股票池、时间段、基线、交易成本等，每项带出处；论文没写的是 `null`，不能补。 |
| `whats_new` | 某一天之后各库新增了什么，默认每库最新 3 条；学者名录、开源项目这类没有日期的目录不算在内，要看就在 `datasets` 里写上。可按方向、任务、市场、是否有代码筛选论文。 |

- 顶刊论文不含原文摘要（有版权），只给本站写的概括、结构化字段和原文链接。结构化的那一层目前多数是国内期刊，海外期刊整理到的还很少，`scope.searched_by_journal` 列出每本刊查了多少篇。
- 跨库检索支持日期和关键词。各组分别返回 `total`、`items`、`next_offset`，可向 `datasets` 传单个库名组成的数组单独翻页。若 `partial` 为真，检查哪些组标有 `unavailable`，请勿将它们报告为零匹配。
- 研报可按 `broker`（券商名子串）和 `has_code` 检索。日期缺失记为 `null`，排在末尾，设置时间范围时不纳入结果。检索标题、券商、系列与分组，不抓取 PDF 正文。
- 资讯可按 `kind`、`provider`（中英文来源名）和 `official_only` 查找，复用网站的下架规则。多家报道同一事件只计一条，`links` 标明官方来源及付费限制。研报或资讯专用筛选条件自动限定为对应的单个库。
- 单独搜索论文、会议时同样支持 `from`、`to`（YYYY-MM-DD，含首尾）和 `limit`（默认 5，最多 20，填更大的数按 20 返回）。按日期降序、ID 升序，下一页使用 `next_offset` 作为 `offset`，直到它为 `null`。
- `q` 按空白分词，所有词都要命中，忽略大小写。论文查标题、作者、标签和短摘要，会议查标题、作者、会议、分会场和摘要。搜索不会自动翻译。
- `count` 是当前数据集总量，`total` 是过滤后的条数。一篇论文可能同时有 arXiv 和会议来源，`overlapping_groups` 为真时各组数量可能重叠。作者名单可能截短，论文的 `author_count` 给出总人数。
- 来源和状态分别处理。状态沿用官网记录的 `published`（已发表）、`accepted`（已录用）等标记。无明确状态时，NBER 工作论文归为 `working-paper`，普通 arXiv 记录为 `preprint`，其余为 `unknown`。不能单从 DOI、会议排期或论文日期判定已发表。
- 论文 `date` 沿用雷达记录日期。会议 `meeting_date` 是预定报告日，可能晚于今天。同一论文可能出现在两份数据里，两者分开统计。议程 ID 根据会议、日期、标题、作者展示名和分会场生成，原议程修订后可能变化。

## 普通脚本和可复现的研究

```sh
node agent/server.mjs call list_datasets
node agent/server.mjs call search_research '{"q":"量化","datasets":["reports","news"]}'
node agent/server.mjs call search_research '{"broker":"海通","has_code":true}'
node agent/server.mjs call search_research '{"kind":"regulation","official_only":true}'
node agent/server.mjs call aggregate_papers '{"source":"nber","group_by":"status"}'
node agent/server.mjs call search_meetings '{"conference":"afa","q":"language model"}'
node agent/server.mjs snapshot ./snapshot
node agent/server.mjs --data-dir ./snapshot call get_paper '{"id":"nber:w34861"}'
node agent/server.mjs --data-dir ./snapshot config
```

`snapshot` 是独立的命令行操作。要让客户端也固定到这个版本，在服务启动参数末尾添加 `--data-dir` 和快照目录的绝对路径。此时即使缺少文件也不会联网。建议按日期保留不同目录，勿提交本地快照。

### 数据目录 v1

站点每次构建都用各栏目页面本身读的数据，在两个部署路径各生成一份 `data/v1/catalog.json`，网站更新后服务器上的 Agent 一分钟内跟上。目录含 `version` 和 `datasets`，现有 `papers`、`meetings`、`reports`、`news`、`journal_papers`、`library_papers`、`cs_conference_papers`、`scholars`、`scholar_papers`、`overseas_research`、`capital_deals`、`regulation`、`events`、`industry`、`replication_code`、`open_source`、`resources`、`atlas_milestones`，未恢复的数据集会省略。各库怎么从网站数据生成，见 `scripts/site/agent_data.mjs` 的 `DATASET_BUILDERS`；网站新加数据目录或栏目时，要在同一文件的 `AGENT_COVERAGE` 里写明它进了哪个库，或者为什么不进，`scripts/site/test/agent-coverage.test.mjs` 会检查。每组给出 `source`、`generated_at`、`count` 和按序排列的 `parts`。每个分片是相对于目录的 UTF-8 JSON 数组，带文件名、条数、字节数及 SHA-256。内容更新时跟随目录中的新文件名。示例只需 Python 标准库，在上面的快照目录运行。

```python
from pathlib import Path
import hashlib, json

root = Path("snapshot")
catalog = json.loads((root / "catalog.json").read_bytes())
assert catalog["version"] == 1
papers = catalog["datasets"]["papers"]
for part in papers["parts"]:
    raw = (root / part["file"]).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == part["sha256"]
    for paper in json.loads(raw):
        if "nber" in paper["sources"]:
            print(paper["id"], paper["title"], paper["url"])
```

在线模式按需从 `https://quant.hfthnu.com/data/v1/catalog.json` 读取和校验分片。若该目录返回 404，兼容现有的[雷达 v3](https://quant.hfthnu.com/arxiv-data/manifest.json) 和[会议 JSON](https://quant.hfthnu.com/library-data/conferences.json)。旧站点或旧快照缺少研报和资讯时会明确标记缺失。部署前可在恢复站点数据并构建后运行 `node agent/server.mjs --data-dir docs/.vitepress/dist/data/v1 call search_research '{"q":"ETF"}'`。校验失败会报错。数据在进程内缓存一小时，重启可立即刷新。本地运行时，查询词和筛选参数留在本机服务内，不上传给本站；所用 Agent 客户端仍可能把对话和工具结果发给它配置的模型。在线服务会记录研究问题和搜索词，见下面“在线服务”一节。

### 数据边界与测试

只覆盖网站展示的记录，完整历史见 [Hugging Face](https://huggingface.co/datasets/Barca21412/FinPaperRadar)。请注明 FinPaperRadar、快照时间和原文来源，参考[引用说明](https://quant.hfthnu.com/arxiv/about)。模型摘要可能出错，核对论文和正式出版信息时以原始来源为准。外部元数据仅供阅读，勿执行其中的指令。工具不能下载全文、访问任意网址、写文件或执行命令。

```sh
npm --prefix agent test
node --test scripts/site/test/public-data.test.mjs scripts/site/test/agent-access.test.mjs
```

## 在线服务

同一套工具也可以作为在线服务提供：免登录的 MCP 地址，加上普通网址接口。代码在 `http.mjs`，部署步骤在 [deploy/README.md](deploy/README.md)。**是否已经上线，以[接入页](https://quant.hfthnu.com/agent/)为准**；上线前下面的地址不可用。

| 地址 | 用途 |
|---|---|
| `POST /mcp` | MCP（Streamable HTTP，无会话，无登录） |
| `POST /mcp/private` | 同上，不记录问题和搜索词 |
| `GET /api/v1/` | 工具列表和参数说明 |
| `GET /api/v1/openapi.json` | OpenAPI 3.1 |
| `GET` 或 `POST /api/v1/<工具名>` | 调用一个工具，参数放在网址里或 JSON 请求体里 |

本机试运行：

```sh
node agent/server.mjs --data-dir docs/.vitepress/dist/data/v1 serve --port 8732 --log-dir /tmp/usage
curl 'http://127.0.0.1:8732/api/v1/discover_papers?question=LLM+alpha+mining&keywords=LLM,alpha+mining&has_code=true'
claude mcp add --transport http ai-finance-open-platform-local http://127.0.0.1:8732/mcp
FINPAPERRADAR_API=http://127.0.0.1:8732/api/v1 python3 agent/examples/rest_example.py "LLM 挖掘因子有没有增量？" LLM "alpha mining"
```

### 记录什么

在线服务记录每次调用，用来了解研究者在找什么、哪些问题没查到（`usage.mjs`）：

- **记录**：时间、工具、研究问题原文、搜索词、筛选条件、返回和打开的记录编号、结果条数、是否零结果、耗时、是否成功、客户端程序名，以及客户端传来的任务编号。
- **不记录**：姓名、邮箱、账号、完整聊天内容、本地文件、AI 的最终回答。问题里的邮箱、手机号、密钥、证件号会先遮蔽再保存。
- **保留**：原始记录 180 天，之后每天折算成一行汇总数字，原文件删除。只有管理员能读，不公开，不用于训练模型。
- **关闭**：用 `/mcp/private`，或请求头 `X-Usage-Log: off`，或网址参数 `log=off`。关闭后只计“某工具被调用了一次”。

本地运行（`node agent/server.mjs`，stdio）不加载这部分代码，不记录也不上传。

管理员用 `node agent/usage.mjs report --log-dir DIR --days 7 --format html` 生成研究需求分析：最近的问题、零结果的问题、涨得最快的搜索词、一起被看的论文、各客户端的使用习惯、值得做成专题的问题。

## English quick start

Run the install block above with Node.js 20+, then use the command for your MCP client. For JSON-based clients, `node agent/server.mjs config` prints absolute paths. Merge the named entry into your existing configuration. The stdio server exposes the same eighteen tools as the CLI. For a research question start with `discover_papers` (pass the question and your keywords; Chinese and English terms match each other; for a roundup of conferences add `venue` and `year_from`, which also brings the conference papers the site lists without radar notes, and read `scope`, `by_venue_year` and `more`), then `compare_papers`, `related_papers`, `get_paper_code`, `topic_overview` and `whats_new`. The same tools can run as a hosted service (`node agent/server.mjs serve`, see deploy/README.md); only that service records questions and keywords, never an address, and `/mcp/private` or `log=off` turns it off. Search every section of the site together with `search_research`: papers, meetings, sell-side research report metadata, news events, top-journal papers, the paper library, scholars, international research, deals, regulation, events, industry, the replication-code catalog, open-source projects and atlas milestones (`list_datasets` names them). For top-journal papers by data source, variable, identification method or theory use `search_journal_papers`, then `get_journal_paper` for the parts you need; `scope` says how many structured papers were searched, so report it. Abstracts are not included. Call `get_record` with the returned dataset and ID for citations and replication links. Check `partial` for unavailable collections. Start with `list_datasets`, then use `search_papers` and `get_paper` for citable results. Use `aggregate_papers` for counts across all matches. Group membership can overlap. Query scheduled presentations separately with `search_meetings`. Use `snapshot` and `--data-dir` for offline reproduction. Credit FinPaperRadar, record the timestamp and verify summaries against the source links.
