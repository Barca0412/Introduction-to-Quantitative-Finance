import { tick } from './subscribeSchedule.mjs'

// The count spans short visits to other pages. A new tab starts at zero.
// On a page change or a return from the background, never fire on the first tick.
export const MIN_DWELL = 15
export const IDLE_MS = 30 * 60 * 1000

export function countReading(state, page, path, now) {
  if (!page.last || now - page.last >= IDLE_MS || state.round !== page.round) state.seconds = 0
  if (path !== page.path || now - page.last > 2500 || state.round !== page.round) page.dwell = 0
  page.path = path
  page.last = now
  page.round = state.round
  page.dwell++
  return tick(state, { visible: true, open: false, hold: page.dwell < MIN_DWELL })
}
