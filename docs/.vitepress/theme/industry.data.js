// 产业专题（/industry/）的数据，构建时读入 data/industry/industry.json（人工核对，每条附原始出处和核对日期）。
// 数据很小（几十条），直接放进页面，静态 HTML 里就有全部内容，爬虫和 Agent 不用执行脚本也能读到。
import { readFileSync } from 'node:fs'
import { checkIndustry } from './components/industry/check.mjs'

const FILE = new URL('../../../data/industry/industry.json', import.meta.url)

export default {
  watch: ['../../../data/industry/industry.json'],
  load() {
    return checkIndustry(JSON.parse(readFileSync(FILE, 'utf8')))
  },
}
