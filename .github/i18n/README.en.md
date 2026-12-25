<!-- LANG_SWITCH:START -->
<p align="center"><a href="../../README.md">简体中文</a> · <strong>English</strong></p>
<!-- LANG_SWITCH:END -->

<p align="center">
  <a href="https://quant.hfthnu.com/en/"><img src="../assets/en/hero.svg" width="100%" alt="Introduction to Quantitative Finance (AI+金融与量化研究资源站): quant course lectures, a report and paper index, and a daily AI × finance paper radar"></a>
</p>

<p align="center">
  <a href="https://quant.hfthnu.com/en/"><strong>Site quant.hfthnu.com</strong></a> ·
  <a href="https://quant.hfthnu.com/en/tutorials/"><strong>Tutorials</strong></a> ·
  <a href="https://quant.hfthnu.com/en/arxiv/"><strong>Paper Radar</strong></a> ·
  <a href="https://quant.hfthnu.com/en/library/"><strong>Reports &amp; papers</strong></a> ·
  <a href="#contributing"><strong>Contributing</strong></a> ·
  <a href="https://github.com/Barca0412/Introduction-to-Quantitative-Finance/discussions"><strong>Discussions</strong></a>
</p>

<p align="center">
  <a href="https://github.com/Barca0412/Introduction-to-Quantitative-Finance/stargazers"><img src="https://img.shields.io/github/stars/Barca0412/Introduction-to-Quantitative-Finance?style=flat&color=ffd700" alt="GitHub stars"></a>
  <a href="https://github.com/Barca0412/Introduction-to-Quantitative-Finance/forks"><img src="https://img.shields.io/github/forks/Barca0412/Introduction-to-Quantitative-Finance?style=flat" alt="GitHub forks"></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/github/license/Barca0412/Introduction-to-Quantitative-Finance" alt="MIT License"></a>
  <a href="https://huggingface.co/datasets/Barca21412/FinPaperRadar"><img src="https://img.shields.io/badge/%F0%9F%A4%97%20dataset-FinPaperRadar-yellow" alt="FinPaperRadar dataset on Hugging Face"></a>
  <a href="https://atomgit.com/Barca12345/Introduction-to-Quantitative-Finance"><img src="https://atomgit.com/Barca12345/Introduction-to-Quantitative-Finance/star/new_badge.svg" height="20" alt="AtomGit G-Star"></a>
</p>

> The site has an English version at [quant.hfthnu.com/en](https://quant.hfthnu.com/en/). The lectures are still in Chinese; their English translation is on the way.

## What's here

There is a lot of quant material online, but most of it is either concepts or link lists, and beginners struggle to put "data, factors, backtests, portfolios" together end to end. This project is built around tutorials: each lecture finishes one concrete research task and explains how to read the results and where people usually go wrong.

| Section | What you get |
| --- | --- |
| [Tutorials](https://quant.hfthnu.com/en/tutorials/) | Each lecture is a complete small project, with code, sample data and exercises |
| [Knowledge base](https://quant.hfthnu.com/en/resources/) | Concept pages on the multi-factor framework, data sources, factors, backtesting and portfolio optimisation |
| [Library](https://quant.hfthnu.com/en/library/) | Quant research reports from Chinese brokers (filter by series, broker and date), overseas quant research sources and academic papers, all readable online |
| [Paper Radar](https://quant.hfthnu.com/en/arxiv/) | New arXiv papers every day, tagged and summarised, with semantic search |
| [Resources](https://quant.hfthnu.com/en/resources/) | Hand-picked open-source projects, data APIs, forums and courses |

### Where to start

1. Work through [Lecture 1: CAPM beta for Chinese A-share stocks and industries](https://quant.hfthnu.com/tutorials/01-capm-beta/), from getting the data to reading the betas, in one sitting (in Chinese; the data comes from CSMAR, which needs a university or institutional account).
2. Open the [Paper Radar](https://quant.hfthnu.com/en/arxiv/) to see this week's new AI × finance papers, each with a short summary.
3. To analyse the papers yourself, download the full data from the [Hugging Face dataset](https://huggingface.co/datasets/Barca21412/FinPaperRadar).
4. To search reports, news, papers and meeting programs with Codex, Claude Code or WorkBuddy, [copy a question](https://quant.hfthnu.com/en/agent/) or connect the [read-only MCP server](../../agent/README.md). Scripts can read the [public data catalog](https://quant.hfthnu.com/data/v1/catalog.json) directly.

If this project helps you, a Star ⭐ helps other quant learners find it.

## Lectures

The lectures follow Prof. Guohao Tang's *Quantitative Investment* course at the School of Finance and Statistics, Hunan University. Each one is a complete hands-on project and comes with reference prompts for writing the code with AI coding tools. The lectures are in Chinese for now; English translations are planned.

| Lecture | What it covers |
| --- | --- |
| [Lecture 1: CAPM beta for Chinese A-share stocks and industries](https://quant.hfthnu.com/tutorials/01-capm-beta/) | Estimate industry and stock betas using the CSRC industry classification, plot time-varying betas and compare stocks with their industries |
| [Lecture 2: The value and size effects in the Chinese stock market](https://quant.hfthnu.com/tutorials/02-size-value-effects/) | Sort stocks into deciles by book-to-market and by size, test the value and size effects, and discuss the effect of shell value |
| [Lecture 3: The profitability premium in the Chinese stock market](https://quant.hfthnu.com/tutorials/03-profitability-premium/) | Sort stocks into deciles by quarterly gross profitability, test the premium again after controlling for size and value, and look at profitability–value hedging and drawdowns |

All three lectures use the CSMAR database (a university or institutional account is required). More lectures are on the way; see the [tutorials page](https://quant.hfthnu.com/en/tutorials/).

<a id="section-arxiv"></a>

## FinPaperRadar · AI × Finance Paper Radar

Every day we fetch new papers from 15 arXiv categories (from cs.LG and stat.ML we keep only finance-related ones). An LLM tags each paper by research area, extracts keywords and writes a short summary; the site adds trend charts, institution filters and semantic search. Start at [quant.hfthnu.com/en/arxiv](https://quant.hfthnu.com/en/arxiv/).

The full history is published as Parquet in the [Hugging Face dataset](https://huggingface.co/datasets/Barca21412/FinPaperRadar), mirrored in the GitHub Release [`radar-data`](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/releases/tag/radar-data); neither is kept in git. The tags, summaries, scores and embeddings we generate are licensed CC BY 4.0; the arXiv metadata itself is CC0. The pipeline code lives in [`scripts/arxiv_radar/`](../../scripts/arxiv_radar/).

<!-- ARXIV_RADAR_STATUS:START -->
<p align="center">
  <a href="https://quant.hfthnu.com/en/arxiv/"><img src="../assets/en/radar-snapshot.svg" width="100%" alt="FinPaperRadar snapshot: 1,926 AI × finance papers on the site, 1,445 of them core; newest paper 2026-12-24. By finance domain: Credit, Banking &amp; Payments 430, Trading &amp; Execution 305, Portfolio &amp; Risk 302, Asset Pricing &amp; Factors 266, Corporate Finance &amp; Accounting 216, Financial Text &amp; Sentiment 149."></a>
</p>

As of 2026-12-25, the site lists 1,926 AI × finance papers (1,445 core, since 2022); the newest was published on 2026-12-24. The open dataset holds all 45,820 papers fetched so far, relevant or not.
<!-- ARXIV_RADAR_STATUS:END -->

<p align="center">
  <img src="../assets/en/radar-pipeline.svg" width="100%" alt="How the Radar updates every day: new papers from 15 arXiv categories are fetched daily by GitHub Actions; an LLM tags each paper, summarises it and scores its relevance; the results go to the site quant.hfthnu.com, the Hugging Face dataset and this README">
</p>

- **Updated automatically every day**: GitHub Actions fetches arXiv once a day and publishes the results to the site, the dataset and this README; the numbers and images above are redrawn the same day.
- **arXiv pauses are explained**: when arXiv skips an announcement for a holiday, or on Fridays and Saturdays when it never announces, the site and this page say why and when the next batch is due, so nobody mistakes it for a broken Radar.
- **Fully open data**: the complete history is on Hugging Face and in the GitHub Release, ready to download and analyse.

<a id="section1"></a>

## Material in this repository

- [Sell-side quant research reports](https://quant.hfthnu.com/en/library/) (Chinese): series from Huatai (AI and multi-factor), Haitong, alternative trading strategies, fund research and more; the original files are in [`资料/卖方金工研报`](../../资料/卖方金工研报)
- [Academic papers](https://quant.hfthnu.com/en/library/papers): investor sentiment, behavioural finance and related topics; the original files are in [`论文`](../../论文)
- [Backtest code for technical indicators](../../资料/技术指标回测代码)
- [Code notes from quant research internships](https://github.com/Barca0412/Note-for-Programming)

<a id="section2"></a>

## Curated public material

The notes below are in Chinese.

- [Data sources and alternative data](../../资料/数据源与另类数据.md)
- [Backtesting frameworks](../../资料/回测.md)
- [Factor mining and evaluation](../../资料/因子挖掘.md)
- [Factor mining with neural networks (Feishu doc)](https://hnufintech.feishu.cn/wiki/PkCdw7MpKixStVkyIHwcTVhKngh)
- [Portfolio optimisation and risk control](../../资料/投资组合优化与风控.md)

### Open-source projects

#### Multi-factor frameworks
- [microsoft/qlib](https://github.com/microsoft/qlib) - AI-oriented quant investment platform with automated factor mining
- [etccapital/MultiFactor](https://github.com/etccapital/MultiFactor) - Multi-factor backtesting framework based on Huatai's research reports
- [HUANG-NI-YUAN/Multi-Factor_Model](https://github.com/HUANG-NI-YUAN/Multi-Factor_Model) - 15-factor quant investment framework

#### Backtesting frameworks
- [kernc/backtesting.py](https://github.com/kernc/backtesting.py) - Lightweight, fast Python backtesting library
- [polakowo/vectorbt](https://github.com/polakowo/vectorbt) - Very fast vectorised backtesting, built for large parameter sweeps
- [manifoldbt/manifoldbt](https://github.com/manifoldbt/manifoldbt) - High-performance Python backtesting engine with a Rust core: vectorised signals, realistic fills (fees, slippage, look-ahead bias), parameter sweeps, walk-forward and Monte Carlo
- [stefan-jansen/zipline-reloaded](https://github.com/stefan-jansen/zipline-reloaded) - Maintained fork of Quantopian's event-driven framework

#### Factor mining and machine learning
- [RndmVariableQ/AlphaAgent](https://github.com/RndmVariableQ/AlphaAgent) - LLM-driven factor mining (KDD 2025)
- [nshen7/alpha-gfn](https://github.com/nshen7/alpha-gfn) - Alpha factor mining with GFlowNets
- [microsoft/RD-Agent](https://github.com/microsoft/RD-Agent) - Multi-agent automated R&D
- [AutoResearch-Factory/AgonAlpha](https://github.com/AutoResearch-Factory/AgonAlpha) - Autonomous multi-agent alpha mining with LLMs; 17 SPECTACULAR ratings from 60 submissions on WorldQuant BRAIN

#### Portfolio optimisation
- [dcajasn/Riskfolio-Lib](https://github.com/dcajasn/Riskfolio-Lib) - Professional portfolio optimisation with 24 risk measures
- [PyPortfolioOpt](https://pyportfolioopt.readthedocs.io) - Efficient frontier, Black-Litterman

#### Reinforcement-learning trading
- [AI4Finance-Foundation/FinRL](https://github.com/AI4Finance-Foundation/FinRL) - Open-source financial reinforcement learning framework
- [AI4Finance-Foundation/FinRL-Trading](https://github.com/AI4Finance-Foundation/FinRL-Trading) - Live trading, v2.0

#### Deep-learning time-series forecasting
- [gonzalopezgil/xlstm-ts](https://github.com/gonzalopezgil/xlstm-ts) - Time-series forecasting with extended LSTM
- [sinanw/lstm-stock-price-prediction](https://github.com/sinanw/lstm-stock-price-prediction) - Multivariate stock price prediction with LSTM

#### Sentiment analysis
- [FelixCharotte/NLP_Fnews](https://github.com/FelixCharotte/NLP_Fnews) - Financial news sentiment analysis with LLaMA 3
- [Kanishk1420/FinReport](https://github.com/Kanishk1420/FinReport-Explainable-Stock-Earnings-Forecasting-via-News-Factor) - Earnings forecasting with FinBERT and LSTM

#### Crypto
- [freqtrade/freqtrade](https://github.com/freqtrade/freqtrade) - Open-source crypto trading bot
- [Open-Trader/opentrader](https://github.com/Open-Trader/opentrader) - Self-hosted trading bot

#### All-in-one platforms
- [vnpy/vnpy](https://github.com/vnpy/vnpy) - VeighNa, a Chinese open-source quant trading framework
- [leoncuhk/awesome-quant-ai](https://github.com/leoncuhk/awesome-quant-ai) - Curated AI/ML quant resources
- [chaosquant2022/ML-Quant](https://github.com/chaosquant2022/ML-Quant) - Collection of machine-learning quant strategies
- ...

### High-frequency trading

- [nkaz001/hftbacktest](https://github.com/nkaz001/hftbacktest) - Backtesting for high-frequency trading and market making, with L2/L3 tick data
- [sohaibelkarmi/High-Frequency-Trading-Simulator](https://github.com/sohaibelkarmi/High-Frequency-Trading-Simulator) - Sandbox for market microstructure research with a C++17 limit order book
- [visualHFT/VisualHFT](https://github.com/visualHFT/VisualHFT) - Real-time market microstructure analytics, including VPIN
- [High-Frequency-Trading-Model-with-IB](https://github.com/jamesmawm/High-Frequency-Trading-Model-with-IB)
- [hummingbot: high-frequency crypto trading bots](https://github.com/hummingbot/hummingbot)
- [tribeca: a high-frequency, market-making cryptocurrency trading platform](https://github.com/michaelgrosner/tribeca)
- ...

### Fund research

- [FundCombination](https://github.com/MrDujing/FundCombination)
- Sell-side reports on fund research are in the [library · fund research](https://quant.hfthnu.com/en/library/#基金研究) (Chinese)
- ...

### Quant forums

- In China (Chinese-language)

  - [JoinQuant (聚宽)](https://www.joinquant.com/)
  - [VeighNa community](https://www.vnpy.com/forum/)
  - [MyQuant community (掘金量化)](https://bbs.myquant.cn/)
  - [Datayes! Uqer (优矿)](https://uqer.datayes.com/v3/community/list)
  - [TBQuant community (开拓者)](https://www.tbquant.net/forum)
  - [BigQuant](https://bigquant.com/)
  - [FMZ Quant (发明者量化)](https://www.fmz.com/)
  - [Pobo Quant (真格量化)](https://quant.pobo.net.cn/login#/)
  - ...
- International

  - [Allocate Smartly](https://allocatesmartly.com/)
  - [Financial Hacker](https://financial-hacker.com/)
  - [Quantstart](https://www.quantstart.com/)
  - [Macrosynergy](https://research.macrosynergy.com/)
  - [Raposa](https://raposa.trade/blog/)
  - [Finominal](https://finominal.com/?country=US)
  - ...

### Courses and learning

The courses below are in Chinese.

- [Quantitative analysis of financial big data (金融大数据量化分析)](https://github.com/plouto-quants/FBDQA-2019A)
- [Renmin University: *Financial Econometrics and Quant Strategy Analysis* and *Quant Trading Strategy Analysis and System Design*](https://github.com/xhlgogo/Quantitative-Investment-Trading-system)
- [Datawhale open-source quant course (whale-quant)](https://github.com/datawhalechina/whale-quant)
- ...

### Tools (work in progress)

- [Connected papers](https://www.connectedpapers.com/)
- [from Data to Viz](https://www.data-to-viz.com/)
- [Python Graph Gallery](https://python-graph-gallery.com/)
- [Finance working papers: SSRN](https://www.ssrn.com/index.cfm/en/)
- [arxiv](https://arxiv.org/)
- ...

## Contact and collaboration

This project is maintained by the Hunan University FinTech Association, Quant Group. We welcome conversations about the lectures, the dataset, course collaboration or research collaboration.

- Email: qgh124430@hnu.edu.cn / guohaoqi@u.nus.edu
- WeChat: qgh985695077
- [About the Hunan University FinTech Association](https://www.guohaoqi.cn/hft-association)

<div align="center">
  <img width="420" alt="Scan to join the Hunan University FinTech Association (HFT) member group and internship group" src="https://github.com/user-attachments/assets/60a940e6-88b6-4c6d-ae86-6c125085ca14" />
</div>

Attribution, licensing and how to cite are on the [about page](https://quant.hfthnu.com/about) (Chinese).

<a id="contributing"></a>

## Contributing

We welcome fixes, new resources, code and tutorials. **Credit follows the work each person did.** Each person can choose a name, nickname or GitHub username for the credits, or opt out of public credit. See the [contribution and credit guidelines](../CONTRIBUTING.md) (in Chinese).

- **Individual work.** Open your own pull request (PR) and explain what you changed and why.
- **Team projects.** Each contributor should submit their own module when practical. For changes that are hard to split, one person can open a single PR and describe each co-author's work.
- **Co-authored tutorials.** Send your chapter to the tutorial lead. The lead confirms the credits with all contributors and submits the complete tutorial in one PR. Contributors can take part without a GitHub account.

Share ideas in [Discussions](https://github.com/Barca0412/Introduction-to-Quantitative-Finance/discussions) in English or Chinese, or see the [developer guide](../CONTRIBUTING.md#开发者共创), [tutorial template](../templates/tutorial/) and [resource guidelines](../CONTRIBUTING.md#往资源清单里加项目).

The list below reflects commit counts. Each tutorial records its own authors and their contributions. Project roles such as core maintainer reflect ongoing responsibilities.

<!-- CORE_CONTRIBUTORS:START -->
### Core contributors

Contributors with 5 or more commits on the main branch. Updated daily.

<p>
  <a href="https://github.com/Barca0412"><img src="../assets/contributors/Barca0412.svg" width="228" height="84" alt="Barca0412"></a>
  <a href="https://github.com/Fynn-jx"><img src="../assets/contributors/Fynn-jx.svg" width="228" height="84" alt="Fynn-jx"></a>
</p>
<!-- CORE_CONTRIBUTORS:END -->

## Star History

<div align="center">
  <img src="https://api.star-history.com/svg?repos=Barca0412/Introduction-to-Quantitative-Finance&type=Date" alt="Star History Chart" width="600">
</div>

---

For education and research only; nothing here is investment advice.
