// 会议、征稿与竞赛的数据文件：读入并校验 data/events/events.json；buildEnd 用它写每种语言的 .ics。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT } from './lib.mjs'
import { calendar, calendarPath, timeline } from '../../docs/.vitepress/theme/components/events/events.mjs'

export const EVENTS_FILE = join(ROOT, 'data', 'events', 'events.json')

export function loadEvents(file = EVENTS_FILE) {
  if (!existsSync(file)) return { checked: null, rows: [] }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  timeline(data) // 数据有错就让构建失败，不带着错误日期上线
  return data
}

// 每种语言一份 .ics，写进构建目录（/events/calendar.ics、/en/events/calendar.ics）。
export function writeCalendars(outDir, codes, file = EVENTS_FILE) {
  const data = loadEvents(file)
  const nodes = data.rows.length ? timeline(data) : []
  for (const code of codes) {
    const target = join(outDir, calendarPath(code))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, calendar(nodes, data.checked || '1970-01-01', code === 'zh' ? 0 : 1))
  }
}
