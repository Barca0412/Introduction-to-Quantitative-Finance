// Titles of the weekly digests, shared by the pages and config.ts (no vitepress imports).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const parts = (iso) => ({ y: iso.slice(0, 4), m: MONTHS[Number(iso.slice(5, 7)) - 1], d: Number(iso.slice(8, 10)) })
/** 'Nov 30 – Dec 6, 2026', 'Nov 23 – 29, 2026', 'Dec 28, 2026 – Jan 3, 2027' */
export function weekRange({ from, to }) {
  const a = parts(from), b = parts(to)
  if (a.y !== b.y) return `${a.m} ${a.d}, ${a.y} – ${b.m} ${b.d}, ${b.y}`
  return a.m === b.m ? `${a.m} ${a.d} – ${b.d}, ${b.y}` : `${a.m} ${a.d} – ${b.m} ${b.d}, ${b.y}`
}
/** The current week is "This Week"; a past week names its dates. */
export const weekTitle = (w) => (w.current ? `AI in Finance Papers This Week (${weekRange(w)})` : `AI in Finance Papers: Week of ${weekRange(w)}`)
/** Search description of one week. */
export const weekDescription = (w) => {
  const n = w.core?.length ?? w.coreCount ?? 0
  if (!n) return `AI-in-finance papers from ${weekRange(w)}, picked from arXiv, NBER and top conferences. No core papers yet this week.`
  return `${n} core AI-in-finance ${n === 1 ? 'paper' : 'papers'} from ${weekRange(w)}, picked from arXiv, NBER and top conferences, each with a one-line summary and a link to its page.`
}
