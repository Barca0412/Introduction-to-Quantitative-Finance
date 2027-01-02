# 海外机构研究 · 最新研究（研报库 /library/overseas 的数据）

海外资管机构、对冲基金和投行会在官网免费公开研究文章。这里每周收集一次，列在研报库 →「海外机构研究」→「最新研究」：日期、机构、类型、中文标题和英文原标题、简介的中文译文和原文链接。网站只放链接，不转载正文和 PDF。

| 步骤 | 命令 | 产出 |
|---|---|---|
| 取回已有数据 | `python -m scripts.overseas.release restore` | 从数据包 `overseas-data` 下载到 `data/overseas/`（放在哪见 `scripts/data_packages.md`） |
| 收集 | `python -m scripts.overseas.collect [--days 365] [--only aqr,gmo]` | `data/overseas/items.json`，运行记录 `collect_log.jsonl` |
| 写说明 | `python -m scripts.overseas.describe`（要 `LLM_API_KEY`） | 每篇加上收不收、类型、中英文一句话 |
| 页面数据 | `python -m scripts.overseas.site_data [--all]` | `data/overseas/site.json`（网站读它）；`--all` 连没写说明的也列出，只用于本地预览 |
| 测试 | `python3 -m unittest scripts.overseas.tests.test_overseas -v` | |

每周一的 GitHub Actions 是 `.github/workflows/overseas-research.yml`：收集、写说明、生成页面数据，存回 Release `overseas-data`，再调用 `deploy-site.yml` 部署。数据不提交进仓库。

## 规则

- 机构在 `sources.yaml`，加减机构只改这个文件。抓法四种：站点地图、研究栏目列表页、列表页上直接带日期（AQR）、订阅源。每家写明哪些路径是文章。
- 只收有真实发布日期的文章：日期来自文章页的元数据、那家网站自己的日期写法（`config.date`）、列表页或订阅源。站点地图的修改时间只用来缩小范围，不当发布日期。读不到日期的页面记进 `seen`，以后不再读。
- 每家每次最多读 `limit` 篇文章页，从新到旧，所以第一次补一年要跑几周。
- 大模型只读机构名、标题和官网给的简介，不读正文。它判断收不收（产品页、基金推介、公司新闻、活动、入门科普不收），分四类（期刊与工作论文、白皮书与专题研究、备忘录与评论、市场展望），把标题和简介译成专业的中文（术语按 `describe.py` 里的 `GLOSSARY` 统一，机构、基金、指数和人名保留英文），另写一句英文给英文页面。译文里的每个数字都必须出现在标题或简介里，否则退回重写一次。
- 页面列出模型决定收的全部文章。收集时只往回找近一年的新文章，收进来的一直保留，不因超过一年删除。

## 试过但没收的机构

摩根士丹利 Ideas、贝莱德投资研究院、北方信托、GMO（文章页没有可靠的发布日期；GMO 页面上只有「相关文章」的日期）；Two Sigma（订阅源是空的）；Research Affiliates、MSCI（站点地图里找不到文章）；Bridgewater（拒绝自动访问）；Citadel、标普道琼斯指数（返回 403）。它们仍在「机构入口」里。
