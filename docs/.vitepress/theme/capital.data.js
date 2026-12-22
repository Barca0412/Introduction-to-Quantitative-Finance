// 资本：AI × 金融的融资与交易（/capital/）的数据，构建时读入：data/capital/capital.json（每笔交易对照原文核对，写核对日期和来源链接）
// 、汇率表 data/capital/fx.json 和世界地图底图 data/capital/world.json。builtAt 是这次构建的时间：数字带的「近 12 个月」先按它算，浏览器里再换成当天。
import { loadCapital } from '../../../scripts/site/capital.mjs'

export default {
  watch: ['../../../data/capital/capital.json', '../../../data/capital/fx.json', '../../../data/capital/world.json', '../../../data/news/site.json', '../../../data/news/hidden.yaml'],
  load() {
    return { ...loadCapital(), builtAt: Date.parse(process.env.SITE_BUILT_AT || new Date().toISOString()) }
  },
}
