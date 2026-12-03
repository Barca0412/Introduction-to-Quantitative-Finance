// Titles of the weekly digests, shared by the pages and config.ts (no vitepress imports).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const parts = (iso) => ({ y: iso.slice(0, 4), m: MONTHS[Number(iso.slice(5, 7)) - 1], d: Number(iso.slice(8, 10)) })
/** 'Nov 30 – Dec 6, 2026', 'Nov 23 – 29, 2026', 'Dec 28, 2026 – Jan 3, 2027' */
export function weekRange({ from, to }) {
  const a = parts(from), b = parts(to)
  if (a.y !== b.y) return `${a.m} ${a.d}, ${a.y} – ${b.m} ${b.d}, ${b.y}`
  return a.m === b.m ? `${a.m} ${a.d} – ${b.d}, ${b.y}` : `${a.m} ${a.d} – ${b.m} ${b.d}, ${b.y}`
}
/**
 * Title of one weekly digest: its issue number (the first week of daily collection is No. 1)
 * and dates, worded the way people search for it ("AI in finance paper digest").
 */
export const weekTitle = (w) => `AI in Finance Paper Digest No. ${w.issue} (${weekRange(w)})`
/** Search description of one week: how many core papers out of how many this week. */
export const weekDescription = (w) => {
  const n = w.core?.length ?? w.coreCount ?? 0
  const head = `FinPaperRadar weekly digest No. ${w.issue}`
  const all = `${w.papers} new AI-in-finance ${w.papers === 1 ? 'paper' : 'papers'} from ${weekRange(w)}`
  if (!n) return `${head}: ${all}; no core papers yet.`
  return `${head}: ${n} core ${n === 1 ? 'paper' : 'papers'}${w.current ? ' so far' : ''} out of ${all}, each with a one-line summary.`
}
