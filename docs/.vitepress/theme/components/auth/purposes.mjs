// What a reader uses the site for (12-29, the three pages after the first sign-in: Onboarding.vue).
// A purpose changes nothing by itself: it fills in the settings that do (the topic table, the digest's
// sections, the journals and conferences followed) so the reader does not start from empty lists.
// The research skills follow `purposes` on their own (agent/reader-skills.mjs), nothing is written for them.
//
// Stored with the account's settings (agent/account.mjs):
//   purposes        ['quant', 'empirical']                       at most three; no field = not asked yet
//   purpose_detail  { quant: { asset: ['options', 'other'], asset_other: '外汇' } }
//   purpose_note    one sentence for uses the five do not cover
//
// An option may light up topics (`topics`: rows 'd:<domain>', columns 't:<task>'), add digest sections
// (`feeds`, ids of preferences.mjs), follow journal groups (`journals`: 'cn' | 'overseas') or conferences
// (`events`: a field 'finance' | 'aifin' | 'cs', or '@SHORT' for one conference). Options without any of
// these are only kept. `hint` under a question is shown to the reader, so it must stay true to the above.
export const MAX_PURPOSES = 3
export const MAX_TOPICS = 9
export const OTHER = 'other'
export const OTHER_MAX = 30
export const NOTE_MAX = 100

const o = (id, zh, en, effect = {}) => ({ id, zh, en, ...effect })
const q = (id, zh, en, options, hintZh = '', hintEn = '') => ({ id, zh, en, hintZh, hintEn, options: [...options, o(OTHER, '其他', 'Other')] })

export const PURPOSES = [
  { id: 'empirical', zh: '学术研究', en: 'Academic research',
    descZh: '写论文、学位论文或课题，关注顶刊、工作论文和实证方法', descEn: 'Papers, theses and projects; top journals, working papers and empirical methods',
    topics: ['d:asset-pricing', 'd:corporate-finance', 'd:macro-policy'], feeds: ['journals', 'conference', 'scholar', 'events'],
    questions: [
      q('field', '学科方向', 'Discipline', [
        o('finance', '金融学', 'Finance', { journals: ['cn', 'overseas'], events: ['finance'] }),
        o('economics', '经济学', 'Economics', { journals: ['cn', 'overseas'], events: ['finance'] }),
        o('accounting', '会计与管理', 'Accounting and management', { journals: ['cn', 'overseas'], events: ['finance'] }),
        o('cs', '计算机与人工智能', 'Computer science and AI', { events: ['aifin', 'cs'], feeds: ['radar'] }),
        o('stats', '统计与数据科学', 'Statistics and data science', { topics: ['t:forecasting', 't:pricing'] }),
        o('math', '数学与金融工程', 'Mathematics and financial engineering', { topics: ['t:forecasting', 't:pricing'] }),
      ], '决定先关注哪些期刊和会议', 'Sets which journals and conferences you follow first'),
      q('reads', '主要读什么', 'What you mostly read', [
        o('cn-journals', '中文期刊', 'Chinese-language journals', { journals: ['cn'], feeds: ['journals'] }),
        o('en-journals', '英文期刊', 'English-language journals', { journals: ['overseas'], feeds: ['journals'] }),
        o('working-papers', '工作论文', 'Working papers', { feeds: ['journals'] }),
        o('conference-papers', '会议论文', 'Conference papers', { feeds: ['conference'] }),
      ], '决定先选哪些论文栏目', 'Sets which paper sections are picked first'),
      q('doing', '近期在做', 'Working on', [
        o('thesis', '学位论文或课题', 'A thesis or project'),
        o('submit-journal', '准备投稿期刊', 'A journal submission'),
        o('submit-conference', '准备投稿会议', 'A conference submission', { events: ['finance'] }),
        o('frontier', '跟进前沿', 'Keeping up with new work', { feeds: ['radar'] }),
      ], '投稿会议的，个人主页列出金融类会议的截稿', 'For conference submissions, your overview lists finance conference deadlines'),
    ] },
  { id: 'quant', zh: '业界量化投研', en: 'Quant research in industry',
    descZh: '做因子、策略、组合和风险，关注可复现的研究和数据', descEn: 'Factors, strategies, portfolios and risk; reproducible research and data',
    topics: ['d:trading', 'd:portfolio-risk', 't:signal-mining'], feeds: ['radar', 'reports', 'overseas', 'repro'],
    questions: [
      q('asset', '资产', 'Assets', [
        o('a-share', 'A 股', 'A-shares'), o('hk-us', '港股与美股', 'Hong Kong and US equities'), o('futures', '期货与商品', 'Futures and commodities'),
        o('options', '期权与衍生品', 'Options and derivatives', { topics: ['d:derivatives'] }),
        o('fixed-income', '固收与可转债', 'Fixed income and convertibles', { topics: ['d:credit-banking'] }),
        o('crypto', '加密资产', 'Crypto assets', { topics: ['d:crypto-defi'] }),
        o('funds', '基金与多资产', 'Funds and multi-asset'),
      ], '衍生品、加密、固收会点亮对应方向', 'Derivatives, crypto and fixed income light up their areas'),
      q('freq', '频率', 'Frequency', [
        o('intraday', '高频（日内）', 'High frequency (intraday)', { topics: ['d:trading', 'd:market-structure'] }),
        o('daily', '中低频（日到周）', 'Daily to weekly', { topics: ['d:asset-pricing'] }),
        o('long-term', '长期配置（月以上）', 'Long-term allocation', { topics: ['d:portfolio-risk'] }),
      ]),
      q('stage', '研究环节', 'Part of the process', [
        o('factor', '因子与选股', 'Factors and stock selection', { topics: ['t:signal-mining'] }),
        o('timing', '择时与 CTA', 'Timing and CTA', { topics: ['t:forecasting'] }),
        o('portfolio', '组合与风险', 'Portfolio and risk', { topics: ['d:portfolio-risk'] }),
        o('execution', '交易执行', 'Execution', { topics: ['d:trading'] }),
        o('alt-data', '另类数据与文本', 'Alternative data and text', { topics: ['d:fin-nlp'] }),
        o('ml', '机器学习与大模型', 'Machine learning and LLMs'),
      ], '决定第 2 页点亮的方向', 'Sets the areas lit up on the next page'),
    ] },
  { id: 'ai', zh: 'AI 与模型研究', en: 'AI and model research',
    descZh: '做金融大模型、智能体或评测，关注 arXiv 和顶会', descEn: 'Financial LLMs, agents and evaluation; arXiv and top conferences',
    topics: ['d:fin-nlp', 't:understanding', 't:generation'], feeds: ['radar', 'conference', 'news-product'],
    questions: [
      q('object', '研究对象', 'What you study', [
        o('llm', '金融大模型与文本', 'Financial LLMs and text', { topics: ['t:understanding', 't:generation'] }),
        o('agents', '智能体', 'Agents', { topics: ['t:decision', 't:simulation'] }),
        o('timeseries', '时间序列预测', 'Time-series forecasting', { topics: ['t:forecasting'] }),
        o('graph', '图与知识图谱', 'Graphs and knowledge graphs'),
        o('eval', '评测与基准', 'Evaluation and benchmarks'),
        o('compliance', '可解释与合规', 'Explainability and compliance', { feeds: ['news-regulation'] }),
      ]),
      q('venues', '关注的会议', 'Conferences you follow', [
        o('ml', '机器学习（NeurIPS、ICML、ICLR）', 'Machine learning (NeurIPS, ICML, ICLR)', { events: ['@NeurIPS', '@ICML', '@ICLR'] }),
        o('nlp', '自然语言（ACL、EMNLP）', 'NLP (ACL, EMNLP)', { events: ['@ACL', '@EMNLP'] }),
        o('dm', '数据挖掘（KDD、WWW）', 'Data mining (KDD, WWW)', { events: ['@KDD', '@WWW'] }),
        o('aifin', 'AI × 金融（ICAIF）', 'AI × finance (ICAIF)', { events: ['@ICAIF'] }),
      ], '先关注这些会议，个人主页列出截稿', 'Follows these conferences; your overview lists their deadlines'),
    ] },
  { id: 'industry', zh: '金融业务与产业跟踪', en: 'Financial business and industry',
    descZh: '在银行、券商、资管、投资机构或咨询工作，关注应用、融资和监管', descEn: 'Banks, brokers, asset managers, investors and consultancies; applications, funding and regulation',
    topics: ['d:credit-banking', 'd:insurance-household', 't:risk-assessment'], feeds: ['news-regulation', 'news-institution', 'news-capital', 'news-product'],
    questions: [
      q('business', '关注的业务', 'Lines of business', [
        o('primary', '一级市场（创投、融资并购）', 'Private markets (venture, funding, M&A)', { feeds: ['news-capital'] }),
        o('secondary', '二级市场（投研、交易）', 'Public markets (research, trading)', { feeds: ['reports', 'overseas'] }),
        o('banking', '银行与信贷', 'Banking and credit', { topics: ['d:credit-banking'] }),
        o('insurance', '保险', 'Insurance', { topics: ['d:insurance-household'] }),
        o('asset-mgmt', '资管与财富管理', 'Asset and wealth management', { topics: ['d:portfolio-risk'] }),
        o('payments', '支付与金融科技', 'Payments and fintech', { feeds: ['news-product'] }),
        o('regulation', '监管与合规', 'Regulation and compliance', { feeds: ['news-regulation'] }),
      ]),
      q('region', '关注的地区', 'Regions', [
        o('mainland', '中国内地', 'Mainland China'), o('hk', '香港', 'Hong Kong'), o('sea', '新加坡与东南亚', 'Singapore and Southeast Asia'),
        o('us', '美国', 'United States'), o('europe', '欧洲与英国', 'Europe and the UK'),
      ]),
    ] },
  { id: 'learning', zh: '学习入门', en: 'Learning the field',
    descZh: '上课、备考、求职或转行，从教程和讲义开始', descEn: 'Courses, exams, job hunting or a career change; start from the tutorials',
    topics: [], feeds: ['tutorials', 'radar'],
    questions: [
      q('learn', '想学什么', 'What you want to learn', [
        o('basics', '金融基础', 'Finance basics'), o('quant-intro', '量化投资入门', 'Introductory quant investing'),
        o('python', 'Python 与数据', 'Python and data'), o('ml-finance', '机器学习与金融', 'Machine learning in finance'),
      ]),
      q('goal', '为了什么', 'What for', [
        o('course', '课程与考试', 'Courses and exams'), o('job', '求职（量化、投研岗）', 'Job hunting (quant, research)'),
        o('switch', '转行', 'A career change'), o('interest', '兴趣', 'Interest'),
      ]),
    ] },
]
export const PURPOSE_IDS = PURPOSES.map((p) => p.id)

// The six roles offered now; accounts made before 12-29 may hold 'industry', which stays valid.
export const ROLE_IDS = ['student', 'faculty', 'finance', 'tech', 'public', 'other']
// Digest sections added for a role, on top of what the reader picked (never removed).
export const ROLE_FEEDS = {
  student: ['events', 'tutorials'], faculty: ['scholar', 'events'], finance: ['reports', 'news-regulation'],
  tech: ['news-product', 'radar'], public: ['news-regulation', 'overseas'],
}

const uniq = (list) => [...new Set(list)]
/** The options chosen under the purposes, in the order of the list above, with the purposes themselves first. */
function chosen(purposes, detail = {}) {
  const out = []
  for (const purpose of PURPOSES) {
    if (!purposes.includes(purpose.id)) continue
    out.push(purpose)
    for (const question of purpose.questions) {
      const picked = detail?.[purpose.id]?.[question.id] || []
      out.push(...question.options.filter((option) => picked.includes(option.id)))
    }
  }
  return out
}
/** Rows and columns of the topic table, each once, in the order of the purposes. At most nine. */
export function presetTopics(purposes, detail) {
  return uniq(chosen(purposes, detail).flatMap((x) => x.topics || [])).slice(0, MAX_TOPICS)
}
export function presetFeeds(purposes, detail) {
  return uniq(chosen(purposes, detail).flatMap((x) => x.feeds || []))
}
/**
 * Journals and conferences to follow first. `journals`: [{ id, group }], `events`: [{ id, short, field, type }]
 * (accountFeed.data.js). Reading habits, when given, decide the journal groups; otherwise the discipline does.
 */
export function presetFollows(purposes, detail, { journals = [], events = [] } = {}) {
  const picks = chosen(purposes, detail)
  const reads = detail?.empirical?.reads || []
  const groups = purposes.includes('empirical') && reads.some((id) => id === 'cn-journals' || id === 'en-journals')
    ? uniq([...(reads.includes('cn-journals') ? ['cn'] : []), ...(reads.includes('en-journals') ? ['overseas'] : [])])
    : uniq(picks.flatMap((x) => x.journals || []))
  const wanted = uniq(picks.flatMap((x) => x.events || []))
  return {
    journals: journals.filter((j) => groups.includes(j.group === 'overseas' ? 'overseas' : 'cn')).map((j) => j.id).slice(0, 100),
    // Conferences only: competitions and workshops are for the reader to add.
    events: events.filter((e) => wanted.includes('@' + e.short) || (e.type === 'conference' && wanted.includes(e.field))).map((e) => e.id).slice(0, 100),
  }
}
/** Topics the purposes would light up that the reader does not have yet (a reader who already chose keeps theirs). */
export function suggestedTopics(purposes, detail, current = []) {
  const rows = new Set(current.filter((k) => !k.includes('|')))
  return presetTopics(purposes, detail).filter((k) => !rows.has(k))
}
/** Adds a row or column to the list as TopicGrid would: cells it covers go, and the list stays within nine. */
export function addTopic(current, key) {
  if (current.includes(key)) return current
  const kept = key.startsWith('d:') ? current.filter((k) => !k.startsWith(key + '|')) : current.filter((k) => !k.endsWith('|' + key))
  return kept.length >= MAX_TOPICS ? current : [...kept, key]
}
export function withRoleFeeds(feeds, role) {
  return uniq([...feeds, ...(ROLE_FEEDS[role] || [])])
}

/** The answers as they are stored: only chosen purposes and known options, the reader's own words only next to 其他. */
export function cleanDetail(purposes, detail = {}) {
  const out = {}
  for (const purpose of PURPOSES) {
    if (!purposes.includes(purpose.id)) continue
    const group = {}
    for (const question of purpose.questions) {
      const picked = question.options.map((x) => x.id).filter((id) => (detail?.[purpose.id]?.[question.id] || []).includes(id))
      if (!picked.length) continue
      group[question.id] = picked
      const own = String(detail[purpose.id][question.id + '_other'] || '').trim().slice(0, OTHER_MAX)
      if (picked.includes(OTHER) && own) group[question.id + '_other'] = own
    }
    if (Object.keys(group).length) out[purpose.id] = group
  }
  return out
}
