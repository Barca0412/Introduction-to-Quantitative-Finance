// 会议、征稿与竞赛（/events/）的数据，构建时读入：data/events/events.json（人工核对，每条写核对日期和原文链接）。
// builtAt 是这次构建的时间：页面先按它渲染静态 HTML，浏览器里再换成当前时间算倒计时，避免两次渲染不一致。
import { loadEvents } from '../../../scripts/site/events.mjs'

export default {
  watch: ['../../../data/events/events.json'],
  load() {
    return { ...loadEvents(), builtAt: Date.parse(process.env.SITE_BUILT_AT || new Date().toISOString()) }
  },
}
