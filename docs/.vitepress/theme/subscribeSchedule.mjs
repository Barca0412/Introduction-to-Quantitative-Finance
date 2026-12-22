// When the subscribe card pops up by itself (pure logic, no Vue: tested in
// scripts/site/test/subscribe-schedule.test.mjs).
//
// - First time: after 45 seconds of reading on the site.
// - Each time the reader closes the card, the wait doubles: 2, 4, 8, 16 minutes ... of
//   further reading, with no upper limit.
// - Once the reader has subscribed, never again.
//
// "Reading" means the page is visible and the card is not open; the count carries over
// page changes and reloads (localStorage). Only counts are stored, never the e-mail.

export const FIRST_SECONDS = 45
export const REPEAT_BASE_SECONDS = 120

export const KEYS = {
  done: 'iqf-subscribe-done', // 'subscribed' (older versions also wrote 'shown' / 'dismissed')
  round: 'iqf-subscribe-round', // how many times the reader has closed the card
  seconds: 'iqf-subscribe-seconds', // reading seconds since the card was last closed
}

/** Seconds of reading before the card shows, after `round` closes. */
export function delayFor(round) {
  return round <= 0 ? FIRST_SECONDS : REPEAT_BASE_SECONDS * 2 ** (round - 1)
}

/** localStorage when it works, otherwise a map that lives as long as this page. */
export function makeStore(storage) {
  const memory = new Map()
  return {
    get(key) {
      try { const v = storage?.getItem(key); if (v !== null && v !== undefined) return v } catch { /* blocked */ }
      return memory.has(key) ? memory.get(key) : null
    },
    set(key, value) {
      memory.set(key, String(value))
      try { storage?.setItem(key, String(value)) } catch { /* private mode: memory only */ }
    },
  }
}

/** Current state; the one-shot states of the old version count as one close. */
export function readState(store) {
  const done = store.get(KEYS.done)
  if (done === 'subscribed') return { subscribed: true, round: 0, seconds: 0 }
  let round = Math.max(0, Math.floor(Number(store.get(KEYS.round)) || 0))
  let seconds = Math.max(0, Number(store.get(KEYS.seconds)) || 0)
  if ((done === 'shown' || done === 'dismissed') && round === 0) {
    round = 1
    seconds = 0
    store.set(KEYS.round, round)
    store.set(KEYS.seconds, 0)
    store.set(KEYS.done, '')
  }
  return { subscribed: false, round, seconds }
}

/**
 * One second passes. Returns true when the card should open now.
 * `hold`: the reader is in a PDF reader page. The time still counts, but a card that falls due
 * waits until they leave it, and opens on the next page.
 */
export function tick(state, { visible, open, hold = false }) {
  if (state.subscribed || !visible || open) return false
  const due = delayFor(state.round)
  if (state.seconds < due) state.seconds += 1
  if (state.seconds >= due && !hold) {
    state.seconds = 0
    return true
  }
  return false
}

/** The site's PDF reader pages (/library/read, /arxiv/read, any language or base): no card there. */
export const isReaderPath = (path) => /\/(library|arxiv)\/read(\.html)?$/.test(String(path || ''))

/** The reader closed the card: wait twice as long next time. */
export function afterClose(state) {
  if (state.subscribed) return state
  state.round += 1
  state.seconds = 0
  return state
}

export function saveState(store, state) {
  if (state.subscribed) { store.set(KEYS.done, 'subscribed'); return }
  store.set(KEYS.round, state.round)
  store.set(KEYS.seconds, state.seconds)
}
