// 中文页里的英文机构名后面加括号写中文名（12-28 用户要求），如「University of Southern California（南加州大学）」。
// 对照表 data/org_names_zh.json 只收有通行中文名的机构，没有的照原样显示。
import names from '../../../data/org_names_zh.json' with { type: 'json' }

const hasHan = (s) => /[\u4e00-\u9fff]/.test(s)

/** 机构的中文名；表里没有、或原名已经是中文时返回空字符串。 */
// 中文名自带的区分说明（如「西北大学（美国）」）去掉：英文原名已经能区分，免得括号套括号
export const orgZh = (name) => ((name && !hasHan(name) && names[name]) || '').replace(/（[^（）]*）$/, '')

/** 中文页：英文名（中文名）；英文页或没有中文名：原样。 */
export const orgLabel = (name, zh) => {
  const cn = zh ? orgZh(name) : ''
  return cn ? `${name}（${cn}）` : name || ''
}
