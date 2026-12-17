// Titles and descriptions of the papers-by-month pages, shared by the pages and config.ts
// (no vitepress imports). Text: i18n/messages/paperArchive.mjs.
import { translate } from '../../i18n/core.mjs'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** '2026 年 11 月' / 'November 2026'; papers from before 2026 share the id 'earlier'. */
export function monthName(code, id) {
  if (id === 'earlier') return translate(code, 'paperArchive.earlier')
  const [year, month] = id.split('-')
  return code === 'zh' ? `${year} 年 ${Number(month)} 月` : `${MONTHS[Number(month) - 1]} ${year}`
}
export const archiveTitle = (code, { id }) => translate(code, id === 'earlier' ? 'paperArchive.titleEarlier' : 'paperArchive.title', { month: monthName(code, id) })
export const archiveDescription = (code, { id, count, current }) =>
  translate(code, 'paperArchive.description', { month: monthName(code, id), n: count, current, earlier: id === 'earlier' })
