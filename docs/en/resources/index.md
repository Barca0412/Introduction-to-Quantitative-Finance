---
title: Open-source resource list
seoTitle: "Curated Open-Source Quant Finance Libraries & Tools"
outline: 2
description: "Open-source quant projects for backtesting, factor mining, portfolio optimization, RL trading, HFT and data APIs, each with a reason to use it."
lead: "Selected open-source projects and material for quantitative finance: multi-factor frameworks, backtesting engines, factor mining, machine learning and reinforcement learning for trading, portfolio optimization, high-frequency trading, financial data interfaces and courses, each with a one-line reason to use it."
---

# Open-source resource list

Selected open-source projects and material for quant research, grouped by what they are for, each with a one-line reason to use it.

## Multi-factor quant frameworks

| Project | Description |
|------|------|
| [etccapital/MultiFactor](https://github.com/etccapital/MultiFactor) | A practical multi-factor backtesting framework based on Huatai Securities' financial engineering reports, covering factor data collection, single-factor tests, a return model and a risk model |
| [HUANG-NI-YUAN/Multi-Factor_Model](https://github.com/HUANG-NI-YUAN/Multi-Factor_Model) | A multi-factor framework for quantitative investing with 15 factors that produces backtest reports |
| [microsoft/qlib](https://github.com/microsoft/qlib) | An AI-oriented quantitative investment platform supporting several machine-learning paradigms, market dynamics modeling, reinforcement learning and automated factor mining, including RD-Agent for automated R&D |


## Backtesting frameworks and systems

| Project | Description |
|------|------|
| [kernc/backtesting.py](https://github.com/kernc/backtesting.py) | A compact, efficient Python backtesting library with fast execution, a built-in optimizer and detailed analysis of results |
| [letianzj/quanttrader](https://github.com/letianzj/quanttrader) | A pure-Python event-driven backtesting and live trading system for stocks, futures, options and FX, with IB API integration |
| [polakowo/vectorbt](https://github.com/polakowo/vectorbt) | A very fast vectorized backtesting library built on NumPy and Numba, for very large parameter searches, with Plotly charts |
| [stefan-jansen/zipline-reloaded](https://github.com/stefan-jansen/zipline-reloaded) | The maintained version of Quantopian's event-driven backtesting framework, supporting several markets and integrated with Pandas |


## Factor mining and machine learning

| Project | Description |
|------|------|
| [nshen7/alpha-gfn](https://github.com/nshen7/alpha-gfn) | Mines alpha factors with generative flow networks (GFlowNet), a deep reinforcement learning framework |
| [RndmVariableQ/AlphaAgent](https://github.com/RndmVariableQ/AlphaAgent) | Code for a KDD 2025 paper: LLM-driven automated factor mining with three specialized agents (idea, factor, evaluation) |
| [microsoft/RD-Agent](https://github.com/microsoft/RD-Agent) | A multi-agent framework for factor mining and model optimization that automates the R&D process |
| [ezphuang/rf_stock](https://github.com/ezphuang/rf_stock) | A stock selection model based on random forests and a multi-factor model |


## Portfolio optimization and risk management

| Project | Description |
|------|------|
| [dcajasn/Riskfolio-Lib](https://github.com/dcajasn/Riskfolio-Lib) | A professional portfolio optimization library with 24 risk measures, mean-risk optimization, risk parity, CVaR and maximum drawdown |
| [PyPortfolioOpt](https://pyportfolioopt.readthedocs.io) | Implementations of portfolio optimization methods, including the efficient frontier and Black-Litterman allocation |
| [Gouldh/ML-Portfolio-Optimization](https://github.com/Gouldh/ML-Portfolio-Optimization) | Portfolio optimization that combines machine learning with financial theory, including factor analysis and the Black-Litterman model |
| [domokane/FinancePy](https://github.com/domokane/FinancePy) | A library for derivatives pricing and risk management (options and futures), using Numba for C++-level speed |


## Getting and processing data

| Project | Description |
|------|------|
| [ranaroussi/yfinance](https://github.com/ranaroussi/yfinance) | A library for Yahoo Finance data, with real-time streaming, options data, dividends and more |
| [Ravdar/yfinance-downloader](https://github.com/Ravdar/yfinance-downloader) | A Yahoo Finance download tool with a graphical interface and Excel output |
| [maxisoft/yahoo-finance-data-downloader](https://github.com/maxisoft/yahoo-finance-data-downloader) | An automated, efficient script for downloading OHLCV data, with multithreading |


## Technical indicators and signals

| Project | Description |
|------|------|
| [mzyates/techindicators](https://github.com/mzyates/techindicators) | Technical indicators in pure NumPy: moving averages, RSI, MACD, CCI and more |
| [elkingarcia11/indicator-calculator](https://github.com/elkingarcia11/indicator-calculator) | A module for computing technical indicators: RSI, Stochastic RSI, MACD, ROC, ATR, Bollinger Bands |
| [ubc-mds/stocksignalsr](https://github.com/ubc-mds/stocksignalsr) | An R package for stock buy and sell signals: the 200-day moving average, 10- vs 20-day crossovers, Bollinger Bands |


## Derivatives pricing

| Project | Description |
|------|------|
| [ilchen/options-pricing](https://github.com/ilchen/options-pricing) | Pricing of European and American options, volatility estimation with EWMA and GARCH models, and yield curve construction |
| [just-krivi/option-pricing-models](https://github.com/just-krivi/option-pricing-models) | European option pricing (Black-Scholes, Monte Carlo, binomial tree) in a Streamlit web app |
| [AmirDehkordi/OptionGreeks](https://github.com/AmirDehkordi/OptionGreeks) | Computes and plots option Greeks, with 2D and 3D charts of Delta, Gamma, Theta, Vega and others |
| [JRCon1/greeks-package](https://pypi.org/project/greeks/) | A complete package for first-, second- and third-order Greeks, with no external dependencies and Yahoo Finance option chains built in |


## Deep learning and time series

| Project | Description |
|------|------|
| [sinanw/lstm-stock-price-prediction](https://github.com/sinanw/lstm-stock-price-prediction) | Stock price prediction with a multivariate LSTM, with a complete three-stage workflow (EDA, preprocessing, modeling) |
| [034adarsh/Stock-Price-Prediction-Using-LSTM](https://github.com/034adarsh/Stock-Price-Prediction-Using-LSTM) | An LSTM stock price prediction project using live yfinance data, in a Streamlit web app |
| [A-safarji/Time-series-deep-learning](https://github.com/A-safarji/Time-series-deep-learning) | Time series forecasting with several models (LSTM, BiLSTM, NeuralProphet), implemented in PyTorch |
| [gonzalopezgil/xlstm-ts](https://github.com/gonzalopezgil/xlstm-ts) | Extended LSTM for time series forecasting, with wavelet denoising, for predicting stock trends |


## Reinforcement learning for trading

| Project | Description |
|------|------|
| [AI4Finance-Foundation/FinRL](https://github.com/AI4Finance-Foundation/FinRL) | The first open-source financial reinforcement learning framework, with a complete ecosystem, several markets and many DRL algorithms |
| [manojravindran90/FinRL-Library](https://github.com/manojravindran90/FinRL-Library) | An implementation of the FinRL library with DQN, DDPG, PPO, SAC, A2C and TD3 |
| [AI4Finance-Foundation/FinRL-Trading](https://github.com/AI4Finance-Foundation/FinRL-Trading) | The FinRL trading platform v2.0, with a modular design, a strategy framework, risk management and live trading through Alpaca |
| [theanh97/Deep-RL-Stock-Trading](https://github.com/theanh97/Deep-Reinforcement-Learning-with-Stock-Trading) | Deep RL for stock trading with PPO, A2C, DDPG, SAC and TD3, including trading costs |
| [Albert-Z-Guo/Deep-Reinforcement-Stock-Trading](https://github.com/Albert-Z-Guo/Deep-Reinforcement-Stock-Trading) | Deep RL for portfolio management, in a modular, extensible framework |
| [ICAIF 2020 ensemble strategy](https://github.com/Jung132914/Deep-Reinforcement-Learning-for-Automated-Stock-Trading-Ensemble-Strategy-ICAIF-2020) | An ensemble deep RL strategy (PPO, A2C, DDPG) from an ICAIF 2020 paper |


## High-frequency trading and market microstructure

| Project | Description |
|------|------|
| [nkaz001/hftbacktest](https://github.com/nkaz001/hftbacktest) | A backtesting framework for high-frequency trading and market making that accounts for limit orders, queue position and latency, using L2/L3 tick data |
| [sohaibelkarmi/High-Frequency-Trading-Simulator](https://github.com/sohaibelkarmi/High-Frequency-Trading-Simulator) | A sandbox for market microstructure research: a C++17 limit order book, Hawkes processes and a Streamlit front end |
| [visualHFT/VisualHFT](https://github.com/visualHFT/VisualHFT) | A WPF/C# desktop app for real-time market microstructure analysis, with limit order book charts and microstructure measures such as VPIN |


## Sentiment analysis and news processing

| Project | Description |
|------|------|
| [FelixCharotte/NLP_Fnews](https://github.com/FelixCharotte/NLP_Fnews) | An NLP project for sentiment analysis of financial news, fine-tuning LLaMA 3 and backtesting on Binance data |
| [EthanFalcao/Sentiment-Analysis-in-Financial-Markets](https://github.com/EthanFalcao/Sentiment-Analysis-in-Financial-Markets) | Sentiment analysis of financial news, earnings reports and social media with BERT |
| [MayCooper/Stock-Market-Sentiment-Analysis](https://github.com/MayCooper/Stock-Market-Sentiment-Analysis-NLP-GloVe-TensorFlow) | Sentiment analysis of stock market news with GloVe embeddings, TensorFlow/Keras and NLTK |
| [sandesha21/Stock-Market-News-Sentiment](https://github.com/sandesha21/Stock-Market-News-Sentiment-Analysis-and-Summarization) | Sentiment analysis and summarization of stock market news, using NLP and AI to spot market-moving events |
| [Kanishk1420/FinReport](https://github.com/Kanishk1420/FinReport-Explainable-Stock-Earnings-Forecasting-via-News-Factor) | Forecasts stock returns from news factors, with FinBERT sentiment analysis, LSTM forecasting and EGARCH risk assessment |


## Cryptocurrency trading

| Project | Description |
|------|------|
| [freqtrade/freqtrade](https://github.com/freqtrade/freqtrade) | A free, open-source crypto trading bot with support for many exchanges, backtesting, strategy optimization and control through Telegram or a web UI |
| [Open-Trader/opentrader](https://github.com/Open-Trader/opentrader) | A self-hosted crypto trading bot with built-in strategies (GRID, DCA, RSI), paper trading and backtesting |
| [Allora_HyperLiquid_AutoTradeBot](https://github.com/HarbhagwanDhaliwal/Allora_HyperLiquid_AutoTradeBot) | An AI-driven trading bot (Allora Network + HyperLiquid DEX) |


## Integrated platforms and ecosystems

| Project | Description |
|------|------|
| [vnpy/vnpy](https://github.com/vnpy/vnpy) | An open-source quant trading system framework in Python (VeighNa), with an active community and many features, already used by financial institutions |
| [leoncuhk/awesome-quant-ai](https://github.com/leoncuhk/awesome-quant-ai) | A curated list of AI/ML resources for quantitative investing: strategies, tools and platforms, learning material, research papers and communities |
| [barter-rs/barter-rs](https://github.com/barter-rs/barter-rs) | An algorithmic trading ecosystem in Rust: fast, multithreaded and modular (strategy, risk management), supporting live trading, paper trading and backtesting |


## Volatility forecasting

| Project | Description |
|------|------|
| [iskakovs/GARCH-models](https://github.com/iskakovs/GARCH-models) | Stock volatility forecasting with GARCH models: GARCH(1,1), GARCH-M, EGARCH and others |
| [tommasograndi/market-vol-forecasting](https://github.com/tommasograndi/market-vol-forecasting-with-GARCH-models) | Volatility forecasting for the FTSE MIB index, comparing GARCH, EGARCH, TGARCH and GJR-GARCH |


## Stock selection and fundamental analysis

| Project | Description |
|------|------|
| [SarmadTanveer/F-Score-Calculator](https://github.com/SarmadTanveer/F-Score-Calculator) | A Piotroski F-Score calculator for financial statement analysis and value investing |
| [brodyu/predicting-earnings-surprises](https://github.com/brodyu/predicting-earnings-surprises) | Predicts earnings surprises with machine learning on several combined data sources |
| [pchernic/Stocks_Quant_Analysis](https://github.com/pchernic/Stocks_Quant_Analysis) | Quantitative stock analysis (yfinance, pandas, matplotlib): time series, correlations, returns and more |
| [pranjal-joshi/Screeni-py](https://github.com/pranjal-joshi/Screeni-py) | A stock screener for India's NSE, with technical screens based on breakout probability |


## Financial ratios and valuation

| Project | Description |
|------|------|
| [JerBouma/FinanceToolkit](https://github.com/JerBouma/FinanceToolkit) | A finance toolkit that computes 130+ financial ratios: efficiency, liquidity, profitability, solvency and valuation |


## Candlestick pattern recognition

| Project | Description |
|------|------|
| [l33tquant/candlestick](https://github.com/l33tquant/candlestick) | A candlestick pattern recognition library in Rust: no dependencies, no_std compatible, 30+ traditional Japanese candlestick patterns |
| [ruejo2013/ML-Candlestick-Recognition](https://github.com/ruejo2013/Machine-Learning-Candlestick-Recognition-Trading-Strategy) | Candlestick pattern recognition with machine learning, using Naive Bayes and neural networks to predict market moves |
| [Narfinsel/Candlestick-Pattern-Scanner](https://github.com/Narfinsel/Candlestick-Pattern-Scanner) | A candlestick pattern scanner (MQL5) that detects reversal signals for expert advisors |


## Risk analysis

| Project | Description |
|------|------|
| [JZ-LIANG/Monte-Carlo-VaR](https://github.com/JZ-LIANG/Stocks-Risk-Analysis-using-Monte-Carlo-Simulation) | Portfolio risk analysis with Monte Carlo simulation and multiple regression, estimating VaR (value at risk) |
| [jameshopham/Monte-Carlo-VaR](https://github.com/jameshopham/Application-of-Monte-Carlo-Simulations-in-VaR) | Monte Carlo simulation applied to VaR, with time series feature engineering and charts of risk measures |
| [akashdeepo/ML-Finance-Monte-Carlo-RRR](https://github.com/akashdeepo/ML-Finance-Monte-Carlo-RRR) | Market forecasting that combines Monte Carlo simulation with ensemble machine learning, with risk-reward ratio analysis |


## Suggested combinations

### A quant setup for beginners
1. **Data**: yfinance
2. **Technical indicators**: techindicators or indicator-calculator
3. **Backtesting**: backtesting.py or vectorbt
4. **Portfolio**: Riskfolio-Lib or PyPortfolioOpt

### For experienced researchers
1. **Multi-factor framework**: microsoft/qlib or etccapital/MultiFactor
2. **Factor mining**: RndmVariableQ/AlphaAgent (LLM) or nshen7/alpha-gfn (RL)
3. **Backtesting system**: vectorbt (vectorized) or zipline-reloaded (event-driven)
4. **Deep learning**: FinRL or xlstm-ts

### High-frequency trading development
1. **Backtesting**: hftbacktest or High-Frequency-Trading-Simulator
2. **Market microstructure**: VisualHFT
3. **Analysis**: a custom C++/Rust engine

### Cryptocurrency trading
1. **Bot framework**: freqtrade or opentrader
2. **Data source**: the ccxt library
3. **Strategies**: grid, DCA, technical analysis


## Suggested learning path

### Stage 1: basic tools (1-2 weeks)
- Learn to get data with yfinance
- Understand the basic technical indicators
- Finish your first simple backtest

### Stage 2: multi-factor frameworks (2-3 weeks)
- Understand the idea of a multi-factor model
- Learn MultiFactor or Qlib
- Build and test a single factor yourself

### Stage 3: advanced techniques (3-4 weeks)
- Learn portfolio optimization theory
- Try machine-learning prediction (LSTM/RandomForest)
- Understand risk management frameworks

### Stage 4: going to production (4-6 weeks)
- Choose a suitable backtesting framework (vectorized vs event-driven)
- Build a complete trading system
- Backtest and paper trade thoroughly before trading live

---

*Updated: 27 November 2025 | Source: a systematic search of GitHub (80+ projects)*
