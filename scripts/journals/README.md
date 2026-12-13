# 顶刊新论文（研报库 /library/papers 的数据）

海外和国内金融顶刊近一年发表的全部论文，每周收集一次，列在研报库 →「学术论文」→「顶刊新论文」：日期、期刊、中文标题和原标题、作者、一两句中文概括和原文链接（DOI 或期刊官网）。网站不放摘要原文和全文。

| 步骤 | 命令 | 产出 |
|---|---|---|
| 取回已有数据 | `python -m scripts.journals.release restore` | 从 GitHub Release `journals-data` 下载到 `data/journals/` |
| 收集 | `python -m scripts.journals.collect [--days 365] [--only jf,jryj]` | `data/journals/items.json`，运行记录 `collect_log.jsonl` |
| 写中文 | `python -m scripts.journals.describe`（要 `LLM_API_KEY`） | 中文标题（海外）或英文标题（国内）、一两句中文概括、一句英文 |
| 页面数据 | `python -m scripts.journals.site_data [--all]` | `data/journals/site.json`；`--all` 连没写中文的也列出，只用于本地预览 |
| 测试 | `python3 -m unittest scripts.journals.tests.test_journals -v` | |

每周一和「海外机构研究」在同一个任务里跑（`.github/workflows/overseas-research.yml`）。数据不提交进仓库。

## 规则

- 期刊在 `sources.yaml`。海外期刊用 Crossref 按 ISSN 取（不填邮箱，User-Agent 只写站名）；Crossref 没有摘要的（JFE、Quantitative Finance）用 OpenAlex 补，要 `OPENALEX_API_KEY`。日期用网络版上线日期；Elsevier 只给下一期的出版日期时，用 DOI 注册的日子。
- 国内期刊（金融研究）读官网：当期目录 → 往前每一期 → 每篇文章页的元数据和摘要。出版日期为空时读页面上写的「出版日期」，再不行用上线日期。
- 封面、目录、编委会、勘误、撤稿通知不算论文。
- 大模型读期刊名、标题和摘要，写中文标题和一两句中文概括（先说研究什么，再说发现什么），术语按 `scripts/overseas/describe.py` 的 `GLOSSARY`；国内论文写英文标题和英文概括给英文页面。数字必须出现在标题或摘要里。写完把摘要从数据里删掉。
- Management Science 只收金融、经济和会计方面的论文（`finance: true`）。

## 还没收的期刊

经济研究、管理世界（官网从海外超时）、数量经济技术经济研究、统计研究（403）：等服务器同步脚本在国内服务器上跑通后，放到服务器上抓。中国工业经济（目录靠页面脚本加载）、管理科学学报（当期页面是空壳）暂不收。
