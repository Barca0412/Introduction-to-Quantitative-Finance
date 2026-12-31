// Chinese and English names of the same thing, so that 因子挖掘 also finds
// "alpha mining". Used by the page's trial search and by the MCP/API alike.
// Keep this module free of framework and Node imports.
//
// One line per concept: every spelling on the line stands for all the others.
// The export's taxonomy (topic, task, market and keyword names) is added at run
// time with addPairs().
const LINES = `
大模型|大语言模型|语言模型|llm|large language model|language model
智能体|agent|agentic
多智能体|multi-agent|multi agent|multiagent
因子挖掘|因子发现|alpha挖掘|alpha mining|factor mining|alpha discovery|factor discovery|formulaic alpha|signal mining
因子|alpha factor|factor
遗传规划|遗传算法|genetic programming|symbolic regression|gplearn
选股|股票选择|stock selection|stock picking
收益预测|收益率预测|return prediction|return forecasting|stock prediction
组合优化|投资组合|资产配置|portfolio optimization|portfolio construction|asset allocation
强化学习|reinforcement learning|rl
交易成本|手续费|滑点|transaction cost|trading cost|slippage
样本外|out-of-sample|out of sample|oos
回测|backtest|backtesting
订单簿|限价订单簿|limit order book|order book|lob
高频|高频交易|high-frequency|high frequency|hft
做市|market making|market maker
交易执行|最优执行|trade execution|optimal execution|order execution
情绪|舆情|情感分析|sentiment
新闻|news
财报|年报|earnings|financial report|annual report|10-k
研报|分析师报告|analyst report|sell-side report
时间序列|时序|time series|time-series
基础模型|预训练模型|foundation model|pretrained model
图神经网络|gnn|graph neural network
知识图谱|knowledge graph
深度学习|deep learning|neural network|神经网络
机器学习|machine learning
期权|option
衍生品|derivative
期货|商品期货|futures|commodity
信用风险|违约|credit risk|default
波动率|volatility
风险管理|风险|risk
加密货币|加密资产|数字货币|crypto|cryptocurrency|bitcoin
a股|a-share|a share|china a|chinese stock
美股|us stock|us equity|s&p 500|nasdaq
港股|hong kong
债券|固收|bond|fixed income
外汇|汇率|fx|foreign exchange|exchange rate
评测|基准|benchmark|evaluation
数据泄露|前视偏差|未来函数|data leakage|look-ahead|lookahead|data snooping
可解释|interpretab|explainab
检索增强|rag|retrieval-augmented|retrieval augmented
问答|question answering|qa
欺诈|反洗钱|fraud|anti-money laundering|aml
宏观|货币政策|macro|monetary policy
保险|insurance
另类数据|alternative data
量化|quant
套利|统计套利|arbitrage
对冲|hedging|hedge
定价|pricing
择时|market timing
另类|alternative
生成式|扩散模型|generative|diffusion|gan
市场模拟|仿真|market simulation|simulator|simulation
开源|代码|open-source|open source|code
中国工业企业数据库|工业企业数据库|工企数据库|annual survey of industrial firms|annual survey of industrial enterprises|chinese industrial enterprises database|china industrial enterprise database|china industrial enterprises database|chinese industrial enterprise database|industrial enterprise database|industrial enterprises database|china's industrial enterprise database
国泰安|csmar
万得|wind数据库|wind 数据库|wind database
中国研究数据服务平台|cnrds
中国家庭金融调查|chfs
中国家庭追踪调查|cfps
海关数据库|海关进出口数据|customs data
双重差分|倍差法|difference-in-differences|difference in differences|diff-in-diff
工具变量|instrumental variable|instrumental variables|两阶段最小二乘|2sls
断点回归|regression discontinuity
倾向得分匹配|propensity score matching|psm
合成控制|synthetic control
事件研究|event study
全要素生产率|total factor productivity|tfp
融资约束|financing constraint|financing constraints|financial constraint|financial constraints
信息不对称|information asymmetry|asymmetric information
有限注意|limited attention
交易|trading
风控|风险控制|risk control|risk management
银行|bank|banking
股票|stock|equity|equities
信贷|贷款|credit|loan|lending
资产定价|asset pricing
文本分析|文本挖掘|textual analysis|text analysis|text mining
预测|forecast|forecasting|prediction
公司金融|公司财务|corporate finance
投资者|investor|investors
基金|mutual fund|fund manager|fund flow|fund flows
监管|regulation|regulatory
数字金融|金融科技|digital finance|fintech
气候|气候风险|climate|climate risk
esg|environmental social governance|environmental, social and governance|sustainability
投资|investment|investing
文本|text|textual
人工智能|artificial intelligence|ai
公告|announcement|announcements
分析师|analyst|analysts
并购|merger|mergers|acquisition|acquisitions|m&a
ipo|首次公开发行|initial public offering
`
export const fold = value => String(value || '').normalize('NFKC').toLowerCase()
const CJK = /[㐀-鿿]/
// "order-book", "order_book" and "order/book" are "order book".
const spaced = value => value.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim()
// English words a query may carry that say nothing on their own ("pricing of options").
const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'for', 'to', 'with', 'by', 'at', 'from'])
// An English plural the glossary only knows in the singular: llms → llm, volatilities → volatility.
const singular = word => (/^[a-z]{4,}$/.test(word) && /[^s]s$/.test(word) ? word.replace(/ies$/, 'y').replace(/s$/, '') : word)

export function createGlossary() {
  const groups = new Map()   // spelling -> Set of spellings
  function addLine(spellings, limit = Infinity) {
    const folded = spellings.map(fold).map(s => s.trim())
    const words = [...new Set([...folded, ...folded.map(spaced)].filter(s => s.length > 1))]
    if (words.length < 2) return
    const merged = new Set(words)
    for (const w of words) for (const other of groups.get(w) || []) merged.add(other)
    // Generated pairs must not chain unrelated concepts into one big group.
    if (merged.size > limit) return
    for (const w of merged) groups.set(w, merged)
  }
  for (const line of LINES.trim().split('\n')) addLine(line.split('|'))
  let chinese = null
  let phrases = null
  const reset = () => { chinese = null; phrases = null }
  return {
    /** Pairs from the taxonomy export: [[zh, en], ...]. */
    addPairs(pairs) { for (const pair of pairs) addLine(pair, 12); reset() },
    /** True when the glossary knows another spelling of this word. */
    known(term) { return groups.has(fold(term)) },
    /** The term and everything that means the same, folded. */
    alternatives(term) { const t = fold(term); return [...(groups.get(t) || [t])] },
    /** Chinese has no spaces: cut 大模型因子挖掘 into the known words it is made of. */
    split(token) {
      const t = fold(token)
      if (!CJK.test(t) || groups.has(t) || t.length < 4) return [t]
      chinese ||= [...groups.keys()].filter(w => CJK.test(w)).sort((a, b) => b.length - a.length)
      const found = []
      let rest = t
      for (const word of chinese) if (rest.includes(word)) { found.push(word); rest = rest.split(word).join(' ') }
      const left = rest.split(/\s+/).filter(s => s.length > 1)
      return found.length ? [...found, ...left] : [t]
    },
    /**
     * A query -> its terms. Known phrases of several words ("alpha mining",
     * "limit order book") stay whole; the rest is cut at spaces, and Chinese
     * runs into the known words they are made of. Hyphens count as spaces, an
     * English plural the glossary knows in the singular becomes that word, and
     * small words like "of" are left out unless there is nothing else.
     */
    terms(q) {
      let rest = ' ' + spaced(fold(q)) + ' '
      phrases ||= [...groups.keys()].filter(w => w.includes(' ')).sort((a, b) => b.length - a.length)
      const found = []
      for (const phrase of phrases) {
        const at = rest.indexOf(' ' + phrase + ' ')
        if (at < 0) continue
        found.push([at, phrase])
        rest = rest.slice(0, at) + ' '.repeat(phrase.length + 2) + rest.slice(at + phrase.length + 2)
      }
      const words = [...rest.matchAll(/\S+/g)].flatMap(m => this.split(m[0]).map(term => [m.index, term]))
      const all = [...found, ...words].sort((a, b) => a[0] - b[0]).map(([, term]) => term)
        .map(term => (groups.has(term) || !groups.has(singular(term)) ? term : singular(term)))
      const kept = all.filter(term => !STOP.has(term))
      return kept.length ? kept : all
    },
  }
}
