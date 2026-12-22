// 资讯页（/news/）首屏左下角的「最近截稿」：构建时从 data/events/events.json 挑出接下来的几个官方截稿，
// 只带页面要显示的几项，不把整份日程放进资讯页。浏览器里再按当天的时间去掉已经过去的、算还剩几天。
import { loadEvents } from '../../../scripts/site/events.mjs'
import { timeline, stageOf, upcoming } from './components/events/events.mjs'

const KEEP = 8

export default {
  watch: ['../../../data/events/events.json'],
  load() {
    const built = Date.parse(process.env.SITE_BUILT_AT || new Date().toISOString())
    const data = loadEvents()
    if (!data.rows.length) return { built, rows: [] }
    const rows = timeline(data)
      .filter((r) => r.status === 'official' && stageOf(r.kind) === 'deadline' && upcoming(r, built))
      .slice(0, KEEP)
      .map(({ id, kind, status, when, zone, start, end, endLabel, event }) => ({
        id, kind, status, when, zone, start, end, endLabel,
        event: { id: event.id, title: event.title, short: event.short, field: event.field },
      }))
    return { built, rows }
  },
}
