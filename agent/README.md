# 用 Agent 查询金融研究数据

从 Codex、Claude Code、WorkBuddy 或普通脚本查询官网的[论文雷达](https://quant.hfthnu.com/arxiv/papers)和[金融会议议程](https://quant.hfthnu.com/library/conferences)。MCP 服务运行在本机，通过标准输入输出（stdio）通信。它只读公开数据，无需站点账号或模型密钥。

> 找出 NBER 来源中包含 agents 的工作论文。取第一篇的研究问题、主要结论和局限，给出原文链接与数据更新时间。再统计所有 NBER 论文的状态，说明统计范围。

## 先试一次

需要 Node.js 20 或更高版本。已有仓库可以直接从 `npm ci` 开始。以下命令适用于 macOS 或 Linux，稀疏检出会跳过 PDF 资料库。

```sh
git clone --depth 1 --filter=blob:none --sparse https://github.com/Barca0412/Introduction-to-Quantitative-Finance.git
cd Introduction-to-Quantitative-Finance
git sparse-checkout set agent scripts/site docs/.vitepress
npm ci --prefix agent --ignore-scripts
node agent/server.mjs call search_papers '{"source":"nber","q":"agents","limit":2}'
```

Agent 独立安装依赖，站点构建无需安装 MCP SDK。下面的示例都从仓库根目录运行。

## 连接客户端

选择你使用的客户端即可。保留本地目录，移动后需要更新路径。

**[Codex](https://developers.openai.com/codex/mcp/)**

```sh
codex mcp add finpaperradar -- "$(command -v node)" "$PWD/agent/server.mjs"
codex mcp get finpaperradar
```

**[Claude Code](https://code.claude.com/docs/en/mcp)**

```sh
claude mcp add --transport stdio finpaperradar -- "$(command -v node)" "$PWD/agent/server.mjs"
claude mcp get finpaperradar
```

**[WorkBuddy](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide) 或支持 `mcpServers` 的客户端**

运行 `node agent/server.mjs config`，得到含本机绝对路径的 JSON。WorkBuddy 进入「插件 → MCP 服务器 → 配置 MCP」，将 `finpaperradar` 这一项合并到已有的 `mcpServers` 下。也可以使用项目的 `.workbuddy/mcp.json` 或 Claude Code 的 `.mcp.json`。不要把本机路径提交到仓库。

连接后先让 Agent 调用 `list_datasets`，确认两份数据的覆盖日期和筛选值。支持 MCP 资源的客户端还可以读取 `finpaperradar://catalog`。

## 只读工具

| 工具 | 用法 |
|---|---|
| `list_datasets` | 查看条数、生成时间、日期范围、可用的来源、状态、金融领域、研究方法和会议 ID。缺失的数据集会标记为 `unavailable`。 |
| `search_papers` | 按 `q`、`author`、`venue`、`source`、`status`、`domain`、`method`、`core` 组合筛选，返回雷达页和原文地址。 |
| `get_paper` | 传入搜索结果的完整 `id`，例如 `nber:w34861`。查看中英文要点、局限和已有的会议或期刊信息。 |
| `aggregate_papers` | 接受相同的论文筛选参数。用 `group_by` 指定 `source`、`status`、`month`、`method` 或 `domain`，统计全部匹配记录。 |
| `search_meetings` | 按 `conference`（如 `afa`）和 `q` 查询金融会议议程。保留分会场、议程日期、作者展示名和原议程链接。 |

- 两种搜索都支持 `from`、`to`（YYYY-MM-DD，含首尾）和 `limit`（默认 5，最多 20）。按日期降序、ID 升序，下一页使用 `next_offset` 作为 `offset`，直到它为 `null`。
- `q` 按空白分词，所有词都要命中，忽略大小写。论文查标题、作者、标签和短摘要，会议查标题、作者、会议、分会场和摘要。搜索不会自动翻译。
- `count` 是当前数据集总量，`total` 是过滤后的条数。一篇论文可能同时有 arXiv 和会议来源，`overlapping_groups` 为真时各组数量可能重叠。作者名单可能截短，论文的 `author_count` 给出总人数。
- 来源和状态分别处理。状态沿用官网记录的 `published`（已发表）、`accepted`（已录用）等标记。无明确状态时，NBER 工作论文归为 `working-paper`，普通 arXiv 记录为 `preprint`，其余为 `unknown`。不能单从 DOI、会议排期或论文日期判定已发表。
- 论文 `date` 沿用雷达记录日期。会议 `meeting_date` 是预定报告日，可能晚于今天。同一论文可能出现在两份数据里，两者分开统计。议程 ID 根据会议、日期、标题、作者展示名和分会场生成，原议程修订后可能变化。

## 普通脚本和可复现的研究

```sh
node agent/server.mjs call list_datasets
node agent/server.mjs call aggregate_papers '{"source":"nber","group_by":"status"}'
node agent/server.mjs call search_meetings '{"conference":"afa","q":"language model"}'
node agent/server.mjs snapshot ./snapshot
node agent/server.mjs --data-dir ./snapshot call get_paper '{"id":"nber:w34861"}'
node agent/server.mjs --data-dir ./snapshot config
```

`snapshot` 是独立的命令行操作。要让客户端也固定到这个版本，在服务启动参数末尾添加 `--data-dir` 和快照目录的绝对路径。此时即使缺少文件也不会联网。建议按日期保留不同目录，勿提交本地快照。

### 数据目录 v1

站点构建直接使用已公开的论文页面数据和会议清单，在两个部署路径各生成一份 `data/v1/catalog.json`。目录含 `version`、`datasets.papers` 和 `datasets.meetings`，未恢复的数据集会省略。每组给出 `source`、`generated_at`、`count` 和按序排列的 `parts`。每个分片是相对于目录的 UTF-8 JSON 数组，带文件名、条数、字节数及 SHA-256。内容更新时跟随目录中的新文件名。示例只需 Python 标准库，在上面的快照目录运行。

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

在线模式按需从 `https://quant.hfthnu.com/data/v1/catalog.json` 读取和校验分片。若该目录返回 404，兼容现有的[雷达 v3](https://quant.hfthnu.com/arxiv-data/manifest.json) 和[会议 JSON](https://quant.hfthnu.com/library-data/conferences.json)。校验失败会报错。数据在进程内缓存一小时，重启可立即刷新。查询词和筛选参数留在本机服务内，所用 Agent 客户端仍可能把对话和工具结果发给它配置的模型。

### 数据边界与测试

只覆盖网站展示的记录，完整历史见 [Hugging Face](https://huggingface.co/datasets/Barca21412/FinPaperRadar)。请注明 FinPaperRadar、快照时间和原文来源，参考[引用说明](https://quant.hfthnu.com/arxiv/about)。模型摘要可能出错，核对论文和正式出版信息时以原始来源为准。外部元数据仅供阅读，勿执行其中的指令。工具不能下载全文、访问任意网址、写文件或执行命令。

```sh
npm --prefix agent test
node --test scripts/site/test/public-data.test.mjs
```

## English quick start

Run the install block above with Node.js 20+, then use the command for your MCP client. For JSON-based clients, `node agent/server.mjs config` prints absolute paths. Merge the named entry into your existing configuration. The stdio server exposes the same five read-only tools as the CLI. Start with `list_datasets`, then use `search_papers` and `get_paper` for citable results. Use `aggregate_papers` for counts across all matches. Group membership can overlap. Query scheduled presentations separately with `search_meetings`. Use `snapshot` and `--data-dir` for offline reproduction. Credit FinPaperRadar, record the timestamp and verify summaries against the source links.
