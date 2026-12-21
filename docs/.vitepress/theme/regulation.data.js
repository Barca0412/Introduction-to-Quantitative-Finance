// 监管原文与时间线（/regulation/）的数据，构建时读入：data/regulation/regulation.json（人工核对，每份写核对日期和原文链接）。
// builtAt 是这次构建的时间：页面先按它渲染静态 HTML，浏览器里再换成当天日期，算「接下来」和「将于 … 生效」。
import { loadRegulation } from '../../../scripts/site/regulation.mjs'

export default {
  watch: ['../../../data/regulation/regulation.json', '../../../data/news/site.json', '../../../data/news/hidden.yaml'],
  load() {
    return { ...loadRegulation(), builtAt: Date.parse(process.env.SITE_BUILT_AT || new Date().toISOString()) }
  },
}
