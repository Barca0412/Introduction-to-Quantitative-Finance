# 顶刊新论文（研报库 /library/papers 的数据）

海外和国内金融顶刊近一年发表的全部论文，每周收集一次，列在研报库 →「学术论文」→「顶刊新论文」：日期、期刊、中文标题和原标题、作者、一两句中文概括和原文链接（DOI 或期刊官网）。网站不放摘要原文和全文。

| 步骤 | 命令 | 产出 |
|---|---|---|
| 取回已有数据 | `python -m scripts.journals.release restore` | 从 GitHub Release `journals-data` 下载到 `data/journals/` |
| 收集 | `python -m scripts.journals.collect [--days 365] [--only jf,jryj]` | `data/journals/items.json`，运行记录 `collect_log.jsonl` |
| 写中文 | `python -m scripts.journals.describe`（要 `LLM_API_KEY`） | 中文标题（海外）或英文标题（国内）、一两句中文概括、一句英文 |
| 页面数据 | `python -m scripts.journals.site_data [--all]` | `data/journals/site.json`；`--all` 连没写中文的也列出，只用于本地预览 |
| 打标签 | `python -m scripts.journals.tag --abstracts / --export DIR / --import DIR / --sheet FILE.csv` | 每篇论文的 `tags`：领域、方法、数据、地区、理论、点名的数据库（见下面「金融学标签」） |
| 测试 | `python3 -m unittest scripts.journals.tests.test_journals scripts.journals.tests.test_tags -v` | |

每周一和「海外机构研究」在同一个任务里跑（`.github/workflows/overseas-research.yml`）。数据不提交进仓库。

## 规则

- 期刊在 `sources.yaml`。海外期刊用 Crossref 按 ISSN 取（不填邮箱，User-Agent 只写站名）；Crossref 没有摘要的（JFE、Quantitative Finance）用 OpenAlex 补，要 `OPENALEX_API_KEY`。日期用网络版上线日期；Elsevier 只给下一期的出版日期时，用 DOI 注册的日子。
- 国内期刊（金融研究）读官网：当期目录 → 往前每一期 → 每篇文章页的元数据和摘要。出版日期为空时读页面上写的「出版日期」，再不行用上线日期。
- 封面、目录、编委会、勘误、撤稿通知不算论文。
- 大模型读期刊名、标题和摘要，写中文标题和一两句中文概括（先说研究什么，再说发现什么），术语按 `scripts/overseas/describe.py` 的 `GLOSSARY`；国内论文写英文标题和英文概括给英文页面。数字必须出现在标题或摘要里。写完把摘要从数据里删掉。
- Management Science 只收金融、经济和会计方面的论文（`finance: true`）。

## 金融学标签

金融和经济学者找论文的四个角度，中文刊和英文刊用同一套：领域（金融 12 项、经济 10 项）、方法、数据、地区；另有两行短文字：依据的理论、摘要里点名的数据库，以及一个「新数据」标记。词表在 `tags.yaml`，提示、校验、页面上的名字都从它来；改了 id 或判断标准要把 `version` 加一。

- 校验（`tag.validate`）：取值必须在词表里；答案要抄回论文标题，对不上就拒收；数据库名和「新数据」的原话必须在标题或摘要里一字不差地出现；没有摘要的论文只留领域。
- 已经上页面的论文摘要已删，补打标签分三步：`--abstracts` 把摘要重新取回到 `data/journals/abstracts.json`（只是工作文件，不发布，打完删掉）；`--export` 导出批次给别的模型答；`--import` 检查后写回 `items.json`，被拒的记在 `DIR/rejected.json`。一次性的存量用 Claude Code 里的子代理答，不走 API。
- Crossref 不给摘要的几本（JFE、JBF、Journal of Econometrics、JPE）要 `OPENALEX_API_KEY` 才取得回来。
- **数据说明**（`data_zh` / `data_en`，页面数据里是 `dz` / `de`）：除了「数据」这一组分类（用来筛选），每篇另有一句话写清用的是什么样本、哪个时间段、哪些数据来源，显示在论文页和右侧面板的「数据」一行。只写题目和摘要里说了的；摘要没提就留空。导入时检查：说明里的每个数字（年份、样本量）和每个数据库名都必须在题目或摘要里原样出现，否则整条不收。我们没有全文，所以摘要没写的样本期和数据来源这里也不会有。
- 已经打过标签、但还没有数据说明的论文，单独补：`--export DIR --data-notes` 导出只问数据说明的批次，回答照旧用 `--import DIR` 导入，会并进已有的标签，别的标签不动。
- `--sheet` 导出人工核对表。`site_data.py` 把当前版本的标签写进页面数据（`f`、`m`、`dt`、`r`、`th`、`the`、`ds`、`nd`），并在 `tags` 里列出用到的每个标签的中英文名和篇数。
- 每周新增论文顺带打标签（并进 `describe.py` 的同一次调用）还没做，等词表定稿。

## 从论文原文读数据信息（试做）

摘要很少写样本期、数据来源和指标怎么算，这些在正文的研究设计里。`fulltext.py` 对官网把全文 PDF 开放给所有人的期刊（现在只有金融研究）读原文，每篇写全这几样，存在 `items.json` 每篇的 `data_full` 里（`v: 2`）：

- **样本**（对象、观测单位、观测值数量、处理组和对照组）、**时间段**、**样本筛选**的每一步；
- **指标**：被解释变量、核心解释变量、机制变量、调节变量、工具变量、其他关键变量，每个写名字、符号、怎么算；
- **控制变量**：只列名字和符号，列全；
- **数据来源**：每个来源提供了什么；
- 论文里的一句原话和页码；每个指标、每个来源第一次出现的页码。

不限字数，论文写了的都要写上。

```bash
python -m scripts.journals.fulltext --fetch DIR --only jryj --limit 30   # 下载 PDF（留在 DIR/pdf），转成文字
python -m scripts.journals.fulltext --export DIR --batch 1               # 每篇截出「研究设计」到「结论」之间的正文，写成批次
python -m scripts.journals.fulltext --import DIR                          # 逐条对照原文检查后收下
python -m scripts.journals.fulltext --export DIR --batch 1 --tag r2      # 被拒的带着原因再导出一轮
python -m scripts.journals.fulltext --sheet 核对表.csv                     # 给人核对
```

- `DIR` 是仓库外、网站也访问不到的工作目录。PDF 和转出的文字都留在里面，不用删（2026-12-22 定）：可以存到服务器上不对外的目录（`~/iqf-library-sync/journals/fulltext/`），但不进仓库、不传到 Release、不放进网站目录、不在网站上展示。
- **金融研究官网对每个 IP 每天能下载的全文数量有上限**（2026-12-22 实测下到四十多篇后返回「超过日下载量，请于明日继续」的提示页，`--fetch` 会把它记成 `not a PDF`）。每天最多跑四十篇左右，第二天接着跑；不要换 IP 去绕。
- 需要本机有 `pdftotext`（poppler）。金融研究的 PDF 有三处要修，都在 `clean()` 和 `tidy()` 里：数字和英文被拆成一行一两个字符；正文中间夹着单字水印；小数点、星号、连字符、撇号用的是期刊自己的字体，转出来是私用区字符（不修的话 24.06% 会读成 2406%，*ST 会读成 ST）。
- 给模型的是：首页开头（摘要）、引言里提到数据的句子、从研究设计所在的那一节到结论之前的全部正文（机制变量、调节变量定义在后面几节，所以中间不能省）。一篇约 1.2 万到 1.5 万字。
- **一篇一个批次**（`--batch 1`）。三篇放一批时出过把另一篇论文的样本量写进来的情况。
- 导入时的检查（`validate`）：回答要原样抄回题目；中文里的每个数字都必须是论文里出现过的数（「5」不会因为论文里有「2015」而过关），英文里三位以上的数字同样；每个来源的名字必须在论文里；每个指标和控制变量的名字或符号必须在论文里，至少名字的用词是论文的（论文只给符号和定义时名字由模型起，记 `named: model`，核对表里标 ※）；原话只有在论文里找得到才留。
- 查不了的：指标「怎么算」是模型用自己的话概括的，程序没法逐字核对，只能按页码回查；数字只查「论文里有没有这个数」，查不了它是不是用在了对的地方。表格的列在转出的文字里是乱的，分列的样本量尤其要人工看。
- 页面上怎么显示：`site_data.py` 把每篇的样本、时间段、来源名和指标个数写进 `site.json`（`df`，右侧面板用），其余全部写进 `data/journals/detail.json`（只有论文自己的页面在构建时读，和 `site.json` 一起存在 `journals-data` 里）。论文页的「数据与指标」一栏：样本、时间段、样本筛选、数据来源，然后按被解释变量、核心解释变量、机制、调节、工具、其他分组列指标，最后是控制变量；有了它，「数据」那一行不再显示根据摘要写的那一句。论文里的原话（`quote`）只留在 `items.json` 里供核对，不上页面。

## 每篇论文的页面

每篇论文在本站有自己的页面 `/library/paper/<编号>/`（英文 `/en/library/paper/<编号>/`）；列表里点标题，先在右侧面板里打开这一篇，不直接去期刊官网。

- 编号由 `site_data.py` 的 `slug()` 算出，写在页面数据的 `p` 里：海外刊是「期刊代号-标题前几个词-6 位校验码」，标题是中文的是「期刊代号-8 位校验码」。校验码只由论文的 `id`（DOI 或官网地址）算出，和日期、排序、其他论文无关，所以编号不会变，也不用另存对照表。**不要改 `slug()` 的算法**，改了全部页面的网址都会变。
- 作者超过 4 位时，页面数据另带 `al`（全部作者），列表仍只显示前 4 位。
- 页面由 `scripts/site/journal_pages.mjs` 在构建时生成（路由文件在 `docs/library/paper/[id]/` 和 `docs/en/library/paper/[id]/`），页面组件是 `JournalPaperPage.vue`，右侧面板是 `JournalPaperDrawer.vue`，两者显示的内容都来自 `journalPaper.mjs` 的 `journalView()`。
- 页面只有题目、作者、本站的概括和标签，不放摘要和全文。某个语言没有概括时，那个语言的页面不让搜索引擎收录（`docs/.vitepress/config.ts`）。
- 「相关论文」取同一领域里方法、数据重合最多的 5 篇，只对已打标签的论文有。
- 页面数据里没有 `p`（旧数据）时，站点照常构建，标题仍然直接链接到期刊官网。

## 还没收的期刊

经济研究、管理世界（官网从海外超时）、数量经济技术经济研究、统计研究（403）：等服务器同步脚本在国内服务器上跑通后，放到服务器上抓。中国工业经济（目录靠页面脚本加载）、管理科学学报（当期页面是空壳）暂不收。
