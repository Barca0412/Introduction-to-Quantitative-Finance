// The reader's MCP points for the personal page: what is left and what the account was given.
// From the account service (GET /account/api/points, read only); the local preview shows made-up numbers.
import { api, previewEnabled } from '../../auth.js'

/** { ok: true, balance, granted, spent, calls } or { ok: false } when it cannot be read (never a zero in its place). */
export async function readPoints() {
  if (previewEnabled) return { ok: true, balance: 862, granted: 1000, spent: 138, calls: 97 }
  try {
    const answer = await api('/points')
    const p = answer.points
    return answer.status === 200 && p && Number.isFinite(p.balance) && Number.isFinite(p.granted) ? { ok: true, ...p } : { ok: false }
  } catch { return { ok: false } }
}
