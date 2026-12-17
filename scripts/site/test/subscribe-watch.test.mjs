import test from 'node:test'
import assert from 'node:assert/strict'
import { WATCH_EVERY_MS, WATCH_FOR_MS, watchConfirmation } from '../../../docs/.vitepress/theme/subscribeWatch.mjs'

// A page with a hand-driven clock: `run(n)` lets n timers fire, one after the other.
function page(answers) {
  const state = { time: 0, visible: true, asked: [], confirmed: 0, pending: null, nextId: 1 }
  const options = {
    url: 'https://site.test/api/subscribe/status?w=key',
    onConfirmed: () => { state.confirmed++ },
    fetchImpl: async (url, init) => {
      state.asked.push([url, init])
      const answer = answers.shift() ?? { status: 200, body: { ok: true, confirmed: false } }
      if (answer === 'offline') throw new TypeError('fetch failed')
      return { status: answer.status, json: async () => answer.body }
    },
    visible: () => state.visible,
    setTimer: (fn, ms) => { state.pending = { fn, ms, id: state.nextId }; return state.nextId++ },
    clearTimer: (id) => { if (state.pending?.id === id) state.pending = null },
    now: () => state.time,
  }
  state.watcher = watchConfirmation(options)
  state.run = async (times = 1) => {
    for (let i = 0; i < times; i++) {
      const due = state.pending
      if (!due) return
      state.pending = null
      state.time += due.ms
      await due.fn()
    }
  }
  return state
}
const waiting = { status: 200, body: { ok: true, confirmed: false } }
const done = { status: 200, body: { ok: true, confirmed: true } }

test('asks every three seconds and says so once the link was clicked', async () => {
  const p = page([waiting, waiting, done])
  assert.equal(p.pending.ms, WATCH_EVERY_MS)
  assert.equal(p.asked.length, 0) // nothing before the first three seconds
  await p.run(2)
  assert.equal(p.confirmed, 0)
  await p.run()
  assert.equal(p.confirmed, 1)
  assert.equal(p.pending, null) // and then stops asking
  assert.deepEqual(p.asked[0], ['https://site.test/api/subscribe/status?w=key', { cache: 'no-store' }])
  assert.equal(p.asked.length, 3)
})

test('a page in the background does not ask; back in front it asks at once', async () => {
  const p = page([done])
  p.visible = false
  await p.run(5)
  assert.equal(p.asked.length, 0)
  p.visible = true
  await p.watcher.wake()
  assert.equal(p.asked.length, 1)
  assert.equal(p.confirmed, 1)
})

test('keeps asking through a network error', async () => {
  const p = page(['offline', 'offline', done])
  await p.run(3)
  assert.equal(p.confirmed, 1)
})

test('stops when the key is gone, after an hour, or when told to', async () => {
  const gone = page([waiting, { status: 404, body: { ok: false } }])
  await gone.run(5)
  assert.equal(gone.asked.length, 2)
  assert.equal(gone.pending, null)

  const long = page([])
  await long.run(WATCH_FOR_MS / WATCH_EVERY_MS + 5)
  assert.equal(long.pending, null)
  assert.equal(long.asked.length, WATCH_FOR_MS / WATCH_EVERY_MS)
  assert.equal(long.confirmed, 0)

  const closed = page([done])
  closed.watcher.stop()
  assert.equal(closed.pending, null)
  await closed.watcher.wake()
  assert.equal(closed.asked.length, 0)
  assert.equal(closed.confirmed, 0)
})
