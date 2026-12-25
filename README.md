<!-- LANG_SWITCH:START -->
<p align="center"><strong>简体中文</strong> · <a href="./.github/i18n/README.en.md">English</a></p>
<!-- LANG_SWITCH:END -->

<p align="center">
  <a href="https://quant.hfthnu.com/"><img src="./.github/assets/hero.svg" width="100%" alt="AI+金融与量化研究资源站 · Introduction to Quantitative Finance：量化课程讲义、资料库，和每天更新的 AI × 金融论文雷达"></a>
</p>

<p align="center">
  <a href="https://quant.hfthnu.com/"><strong>网站 quant.hfthnu.com</strong></a> ·
  <a href="https://quant.hfthnu.com/tutorials/"><strong>教程</strong></a> ·
  <a href="https://quant.hfthnu.com/arxiv/"><strong>论文雷达</strong></a> ·
  <a href="https://quant.hfthnu.com/library/"><strong>资料库</strong></a> ·
  <a href="#contributing"><strong>参与贡献</strong></a> ·
  <a href="https://github.com/Barca0412/Introduction-to-Quantitative-Finance/discussions"><strong>参与讨论</strong></a>
</p>

<p align="center">
  <a href="https://github.com/Barca0412/Introduction-to-Quantitative-Finance/stargazers"><img src="https://img.shields.io/github/stars/Barca0412/Introduction-to-Quantitative-Finance?style=flat&color=ffd700" alt="GitHub stars"></a>
  <a href="https://github.com/Barca0412/Introduction-to-Quantitative-Finance/forks"><img src="https://img.shields.io/github/forks/Barca0412/Introduction-to-Quantitative-Finance?style=flat" alt="GitHub forks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Barca0412/Introduction-to-Quantitative-Finance" alt="MIT License"></a>
  <a href="https://huggingface.co/datasets/Barca21412/FinPaperRadar"><img src="https://img.shields.io/badge/%F0%9F%A4%97%20dataset-FinPaperRadar-yellow" alt="FinPaperRadar dataset on Hugging Face"></a>
  <a href="https://atomgit.com/Barca12345/Introduction-to-Quantitative-Finance"><img src="https://atomgit.com/Barca12345/Introduction-to-Quantitative-Finance/star/new_badge.svg" height="20" alt="AtomGit G-Star"></a>
</p>

## 这里有什么

网上的量化资料很多，但大多只给概念或只给清单，初学者很难把"数据、因子、回测、组合"真正串起来做一遍。这个项目的核心是教程：每一讲完成一个具体的研究任务，并说明结果怎么读、哪里容易出错。

| 栏目 | 内容 |
| --- | --- |
| [教程](https://quant.hfthnu.com/tutorials/) | 每一讲是一个完整小项目，附代码、样例数据和练习 |
| [知识库](https://quant.hfthnu.com/wiki/) | 多因子框架、数据源、因子、回测、组合优化的概念页 |
| [资料库](https://quant.hfthnu.com/library/) | 国内券商金工研报（可按系列、券商、时间筛选）、海外机构量化研究、学术论文、金融学会议论文，以及精选开源项目 |
| [论文雷达](https://quant.hfthnu.com/arxiv/) | 每天抓取 arXiv 新论文，打标签、写中文摘要，支持语义检索 |

### 从哪里开始

1. 先做[实战一：计算 A 股个股与行业的 CAPM Beta](https://quant.hfthnu.com/tutorials/01-capm-beta/)，从取数据到读懂 Beta，一讲做完（数据来自 CSMAR，需要高校或机构账号）。
2. 打开[论文雷达](https://quant.hfthnu.com/arxiv/)，看最近 AI × 金融有哪些新论文，每篇都有中文摘要。
3. 想自己分析这些论文，就到 [Hugging Face 数据集](https://huggingface.co/datasets/Barca21412/FinPaperRadar)下载完整数据。
4. 想在 Codex、Claude Code 或 WorkBuddy 里查论文、核对原文和统计来源，到 [Agent 接入页](https://quant.hfthnu.com/agent/) 复制提问指令，或者配置[只读 MCP 工具](./agent/README.md)。[公开数据目录](https://quant.hfthnu.com/data/v1/catalog.json) 支持查询券商研报、金融资讯、雷达论文与会议议程。

如果这个项目对你有帮助，欢迎点一个 Star ⭐，让更多量化学习者看到它。

## 讲义

讲义根据湖南大学金融与统计学院唐国豪教授《量化投资》课程整理，每一讲是一个完整的实战项目，附用 AI 编程工具辅助写代码的参考提示词：

| 讲义 | 内容 |
| --- | --- |
| [实战一：计算 A 股个股与行业的 CAPM Beta](https://quant.hfthnu.com/tutorials/01-capm-beta/) | 按证监会行业估计行业和个股 Beta，画时变 Beta，比较个股与行业的差异 |
| [实战二：中国股票市场的价值效应与规模效应](https://quant.hfthnu.com/tutorials/02-size-value-effects/) | 按账面市值比和市值分十组，检验价值效应与规模效应，讨论壳价值的影响 |
| [实战三：中国股票市场的盈利溢价效应](https://quant.hfthnu.com/tutorials/03-profitability-premium/) | 按季度毛利润资产比分十组，检验盈利溢价；控制规模与价值后再检验，并讨论盈利与价值对冲和回撤 |

这三讲都使用 CSMAR 国泰安数据库（需要高校或机构账号）。更多讲义会陆续上线，见[教程页](https://quant.hfthnu.com/tutorials/)。

<a id="section-arxiv"></a>

## FinPaperRadar · AI × 金融论文雷达

每天从 arXiv 的 15 个分类抓取新论文（cs.LG、stat.ML 只收金融相关的），用大模型打研究标签、提取关键词、写中文摘要，并提供趋势图、机构筛选和语义检索。入口：[quant.hfthnu.com/arxiv](https://quant.hfthnu.com/arxiv/)。

完整历史数据以 Parquet 格式发布在 [Hugging Face 数据集](https://huggingface.co/datasets/Barca21412/FinPaperRadar)，GitHub Release [`radar-data`](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/releases/tag/radar-data) 留有镜像，都不进 git。我们生成的标签、中文摘要、评分和向量按 CC BY 4.0 授权，arXiv 元数据本身是 CC0。流水线代码在 `scripts/arxiv_radar/`。

<!-- ARXIV_RADAR_STATUS:START -->
<p align="center">
  <a href="https://quant.hfthnu.com/arxiv/"><img src="./.github/assets/radar-snapshot.svg" width="100%" alt="论文雷达快照：网站收录 1,926 篇 AI × 金融论文，核心 1,445 篇，最新论文 2026-12-24。按金融领域：信用、银行与支付 430，交易与执行 305，组合与风险管理 302，资产定价与因子 266，公司金融与会计 216，金融文本与舆情 149。"></a>
</p>

截至 2026-12-25，网站收录 1,926 篇 AI × 金融论文（核心 1,445 篇，2022 年起），最新一篇发表于 2026-12-24。
<!-- ARXIV_RADAR_STATUS:END -->

<p align="center">
  <img src="./.github/assets/radar-pipeline.svg" width="100%" alt="论文雷达每天怎么更新：arXiv 15 个分类的新论文，经 GitHub Actions 每日抓取，由大模型打研究标签、写中文摘要、评相关度，再发布到网站 quant.hfthnu.com、Hugging Face 数据集和这份 README">
</p>

- **每天自动更新**：GitHub Actions 每天抓一次 arXiv，处理完自动发布到网站、数据集和这份 README，上面的数字和图也是当天重画的。
- **arXiv 停发会写明**：遇到 arXiv 的假期或周五、周六不发，网站和这里会说明原因和下一期时间，不会让人误以为雷达坏了。
- **数据完全公开**：完整历史数据在 Hugging Face 和 GitHub Release，可以直接下载自己分析。

<a id="section1"></a>

## 仓库里的资料

- [卖方金工研报](https://quant.hfthnu.com/library/)：华泰人工智能、华泰多因子、海通、另类交易策略、基金研究等系列，原文件在 [`资料/卖方金工研报`](./资料/卖方金工研报)
- [学术论文](https://quant.hfthnu.com/library/papers)：投资者情绪、行为金融学等方向，原文件在 [`论文`](./论文)
- [技术指标回测代码](./资料/技术指标回测代码)
- [量化研究实习中的代码笔记](https://github.com/Barca0412/Note-for-Programming)

<a id="section2"></a>

## 公开资料整理

- [数据源与另类数据](./资料/数据源与另类数据.md)
- [回测框架](./资料/回测.md)
- [因子挖掘与评估](./资料/因子挖掘.md)
- [使用神经网络挖掘（飞书文档）](https://hnufintech.feishu.cn/wiki/PkCdw7MpKixStVkyIHwcTVhKngh)
- [投资组合优化与风控](./资料/投资组合优化与风控.md)

### 开源项目

#### 多因子量化框架
- [microsoft/qlib](https://github.com/microsoft/qlib) - AI导向量化投资平台，支持自动因子挖掘
- [etccapital/MultiFactor](https://github.com/etccapital/MultiFactor) - 基于华泰研报的多因子回测框架
- [HUANG-NI-YUAN/Multi-Factor_Model](https://github.com/HUANG-NI-YUAN/Multi-Factor_Model) - 15因子量化投资框架

#### 回测框架
- [kernc/backtesting.py](https://github.com/kernc/backtesting.py) - 简洁高效Python回测库
- [polakowo/vectorbt](https://github.com/polakowo/vectorbt) - 极速向量化回测，支持大规模参数优化
- [manifoldbt/manifoldbt](https://github.com/manifoldbt/manifoldbt) - 基于 Rust 核心的高性能 Python 回测引擎：向量化信号、真实成交（费用/滑点/前视偏差）、参数扫描、walk-forward、蒙特卡洛
- [stefan-jansen/zipline-reloaded](https://github.com/stefan-jansen/zipline-reloaded) - Quantopian事件驱动框架维护版

#### 因子挖掘与机器学习
- [RndmVariableQ/AlphaAgent](https://github.com/RndmVariableQ/AlphaAgent) - KDD 2025 LLM驱动因子挖掘
- [nshen7/alpha-gfn](https://github.com/nshen7/alpha-gfn) - GFlowNet挖掘alpha因子
- [microsoft/RD-Agent](https://github.com/microsoft/RD-Agent) - 多Agent自动化R&D
- [AutoResearch-Factory/AgonAlpha](https://github.com/AutoResearch-Factory/AgonAlpha) - LLM多Agent自主alpha挖掘，WorldQuant BRAIN上60次提交获17个SPECTACULAR

#### 投资组合优化
- [dcajasn/Riskfolio-Lib](https://github.com/dcajasn/Riskfolio-Lib) - 专业组合优化，24种风险度量
- [PyPortfolioOpt](https://pyportfolioopt.readthedocs.io) - 高效前沿、Black-Litterman

#### 强化学习交易
- [AI4Finance-Foundation/FinRL](https://github.com/AI4Finance-Foundation/FinRL) - 开源金融强化学习框架
- [AI4Finance-Foundation/FinRL-Trading](https://github.com/AI4Finance-Foundation/FinRL-Trading) - 实盘交易v2.0

#### 深度学习时序预测
- [gonzalopezgil/xlstm-ts](https://github.com/gonzalopezgil/xlstm-ts) - 扩展LSTM时间序列预测
- [sinanw/lstm-stock-price-prediction](https://github.com/sinanw/lstm-stock-price-prediction) - LSTM多变量股价预测

#### 情感分析
- [FelixCharotte/NLP_Fnews](https://github.com/FelixCharotte/NLP_Fnews) - LLaMA 3财经新闻情感分析
- [Kanishk1420/FinReport](https://github.com/Kanishk1420/FinReport-Explainable-Stock-Earnings-Forecasting-via-News-Factor) - FinBERT+LSTM收益预测

#### 加密货币
- [freqtrade/freqtrade](https://github.com/freqtrade/freqtrade) - 开源加密货币交易机器人
- [Open-Trader/opentrader](https://github.com/Open-Trader/opentrader) - 自托管交易机器人

#### 综合平台
- [vnpy/vnpy](https://github.com/vnpy/vnpy) - VeighNa国产量化交易框架
- [leoncuhk/awesome-quant-ai](https://github.com/leoncuhk/awesome-quant-ai) - AI/ML量化资源精选
- [chaosquant2022/ML-Quant](https://github.com/chaosquant2022/ML-Quant) - 机器学习量化策略合集
- ...

### 高频交易

- [nkaz001/hftbacktest](https://github.com/nkaz001/hftbacktest) - 高频交易和做市回测框架，支持L2/L3 Tick数据
- [sohaibelkarmi/High-Frequency-Trading-Simulator](https://github.com/sohaibelkarmi/High-Frequency-Trading-Simulator) - 市场微观结构研究沙盒，C++17限价簿
- [visualHFT/VisualHFT](https://github.com/visualHFT/VisualHFT) - 实时市场微观结构分析，VPIN等指标
- [High-Frequency-Trading-Model-with-IB](https://github.com/jamesmawm/High-Frequency-Trading-Model-with-IB)
- [hummingbot:high-frequency crypto trading bots](https://github.com/hummingbot/hummingbot)
- [tribeca:A high frequency, market making cryptocurrency trading platform](https://github.com/michaelgrosner/tribeca)
- ...

### 基金研究

- [FundCombination](https://github.com/MrDujing/FundCombination)
- 基金研究相关的卖方研报见 [资料库 · 基金研究](https://quant.hfthnu.com/library/#基金研究)
- ...

### 量化论坛

- 国内

  - [聚宽量化交易平台](https://www.joinquant.com/)
  - [VeighNa量化社区](https://www.vnpy.com/forum/)
  - [掘金量化社区](https://bbs.myquant.cn/)
  - [Datayes!优矿](https://uqer.datayes.com/v3/community/list)
  - [开拓者社区](https://www.tbquant.net/forum)
  - [BigQuant](https://bigquant.com/)
  - [发明者量化](https://www.fmz.com/)
  - [真格量化](https://quant.pobo.net.cn/login#/)
  - ...
- 国外

  - [Allocate Smartly](https://allocatesmartly.com/)
  - [Financial Hacker](https://financial-hacker.com/)
  - [Quantstart](https://www.quantstart.com/)
  - [Macrosynergy](https://research.macrosynergy.com/)
  - [Raposa](https://raposa.trade/blog/)
  - [Finominal](https://finominal.com/?country=US)
  - ...

### 课程&学习

- [金融大数据量化分析](https://github.com/plouto-quants/FBDQA-2019A)
- [人大：《金融计量与量化策略分析》《量化投资交易策略分析与系统设计》](https://github.com/xhlgogo/Quantitative-Investment-Trading-system)
- [Datawhale量化开源课程](https://github.com/datawhalechina/whale-quant)
- ...

### 一些工具[暂存]

- [Connected papers](https://www.connectedpapers.com/)
- [from Data to Viz](https://www.data-to-viz.com/)
- [Python Graph Gallery](https://python-graph-gallery.com/)
- [查金融工作论文:SSRN](https://www.ssrn.com/index.cfm/en/)
- [arxiv](https://arxiv.org/)
- ...

## 交流与合作

本项目由湖南大学金融科技协会 Quant Group 维护。欢迎交流讲义内容、数据集使用、课程合作或研究合作。

- Email：qgh124430@hnu.edu.cn / guohaoqi@u.nus.edu
- 微信：qgh985695077
- [湖南大学金融科技协会介绍](https://www.guohaoqi.cn/hft-association)

<div align="center">
  <img width="420" alt="扫码加入湖南大学金融科技协会 HFT 成员群和实习群" src="https://github.com/user-attachments/assets/60a940e6-88b6-4c6d-ae86-6c125085ca14" />
</div>

署名、授权和引用方式见[关于页](https://quant.hfthnu.com/about)。

<a id="contributing"></a>

## 参与贡献

欢迎修正错误、补充资料、改进代码和讲义。**署名按实际分工确定**，每位参与者可以选择公开姓名、昵称、GitHub 用户名，或不公开署名。详见[贡献与署名规范](./.github/CONTRIBUTING.md)。

- **个人贡献**由本人提交，在 PR 中说明改动和目的。
- **合作开发**优先按模块分别提 PR。难以拆分时，可由一人汇总，在 PR 中注明共同作者和分工。
- **共创教程**由负责人汇总全文、核对署名，统一提一个 PR。参与者把章节交给负责人即可，无需注册 GitHub 账号。

可以先在 [Discussions](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/discussions) 交流想法，或直接查看[开发者共创指南](./.github/CONTRIBUTING.md#开发者共创)、[讲义模板](./.github/templates/tutorial/)和[资源推荐要求](./.github/CONTRIBUTING.md#往资源清单里加项目)。

下方的“核心贡献者”名单按提交次数生成。教程作者和分工以正文署名为准，核心维护者等项目角色按实际承担的职责确定。

<!-- CORE_CONTRIBUTORS:START -->
### 核心贡献者

在主分支提交 5 次及以上的贡献者，每天自动更新。

<p>
  <a href="https://github.com/Barca0412"><img src="./.github/assets/contributors/Barca0412.svg" width="228" height="84" alt="Barca0412"></a>
  <a href="https://github.com/Fynn-jx"><img src="./.github/assets/contributors/Fynn-jx.svg" width="228" height="84" alt="Fynn-jx"></a>
</p>
<!-- CORE_CONTRIBUTORS:END -->

## Star History

<div align="center">
  <img src="https://api.star-history.com/svg?repos=Barca0412/Introduction-to-Quantitative-Finance&type=Date" alt="Star History Chart" width="600">
</div>

---

本项目用于教育与研究，不构成投资建议。
