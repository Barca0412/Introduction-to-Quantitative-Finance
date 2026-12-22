// 学者名录 → 按论文: the papers of each half of the directory in one file, newest first, for the
// list that shows them all (ScholarPapers.vue). Built by gen_library.mjs from data/research/.
//
// Each paper keeps what a row shows: title, date, link, source, at most six authors and how many in
// all, the directory's scholars of that half, whether it is a finance and an AI x finance paper, and
// the meetings it was on the program of. No abstracts.

export const AUTHORS_KEPT = 6

/**
 * @param {Array} works   scholar-works.json works ({id, t, d, u, k, a, p, f, x, m?, v?})
 * @param {Array} people  scholars.json people ({id, fin, ai})
 * @returns {{finance: Array, ai: Array}}
 */
export function scholarPapers(works, people) {
  const halves = { finance: new Set(people.filter((p) => p.fin).map((p) => p.id)), ai: new Set(people.filter((p) => p.ai).map((p) => p.id)) }
  const out = { finance: [], ai: [] }
  for (const w of works) {
    for (const [half, ids] of Object.entries(halves)) {
      const mine = w.p.filter((id) => ids.has(id))
      if (!mine.length) continue
      const row = { id: w.id, t: w.t, d: w.d || '', u: w.u || '', k: w.k, a: (w.a || []).slice(0, AUTHORS_KEPT), an: (w.a || []).length, p: mine, f: w.f ? 1 : 0, x: w.x ? 1 : 0 }
      if (w.m?.length) row.m = w.m.map((m) => ({ m: m.m, u: m.u || '' }))
      out[half].push(row)
    }
  }
  // Newest first; papers without a date last.
  const order = (a, b) => (!a.d - !b.d) || b.d.localeCompare(a.d) || a.t.localeCompare(b.t)
  out.finance.sort(order)
  out.ai.sort(order)
  return out
}
