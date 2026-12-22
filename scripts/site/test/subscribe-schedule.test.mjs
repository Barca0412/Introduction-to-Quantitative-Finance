import test from 'node:test'
import assert from 'node:assert/strict'
import { KEYS, afterClose, delayFor, isReaderPath, makeStore, readState, saveState, tick } from '../../../docs/.vitepress/theme/subscribeSchedule.mjs'

class FakeStorage {
  constructor(entries = {}) { this.map = new Map(Object.entries(entries)) }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null }
  setItem(k, v) { this.map.set(k, String(v)) }
}
const reading = { visible: true, open: false }
// Seconds of reading until the card shows.
function secondsUntilShown(state, limit = 10000) {
  for (let s = 1; s <= limit; s++) if (tick(state, reading)) return s
  return null
}

test('first after 45 seconds, then 2, 4, 8, 16 minutes after each close', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(delayFor), [45, 120, 240, 480, 960])
  const state = readState(makeStore(new FakeStorage()))
  assert.equal(secondsUntilShown(state), 45)
  for (const expected of [120, 240, 480, 960, 1920]) {
    afterClose(state)
    assert.equal(secondsUntilShown(state), expected)
  }
})

test('no counting while the page is hidden or the card is open', () => {
  const state = readState(makeStore(new FakeStorage()))
  for (let i = 0; i < 100; i++) {
    assert.equal(tick(state, { visible: false, open: false }), false)
    assert.equal(tick(state, { visible: true, open: true }), false)
  }
  assert.equal(state.seconds, 0)
})

test('the count and the closes survive a reload', () => {
  const storage = new FakeStorage()
  let state = readState(makeStore(storage))
  secondsUntilShown(state)
  afterClose(state)
  for (let i = 0; i < 100; i++) tick(state, reading)
  saveState(makeStore(storage), state)
  state = readState(makeStore(storage))
  assert.equal(state.round, 1)
  assert.equal(state.seconds, 100)
  assert.equal(secondsUntilShown(state), 20)
})

test('never again after subscribing', () => {
  const storage = new FakeStorage()
  const state = readState(makeStore(storage))
  state.subscribed = true
  saveState(makeStore(storage), state)
  assert.equal(storage.getItem(KEYS.done), 'subscribed')
  const again = readState(makeStore(storage))
  assert.equal(again.subscribed, true)
  assert.equal(secondsUntilShown(again, 100000), null)
})

test('the old one-shot states count as one close', () => {
  for (const old of ['shown', 'dismissed']) {
    const storage = new FakeStorage({ [KEYS.done]: old, [KEYS.seconds]: '45' })
    const state = readState(makeStore(storage))
    assert.equal(state.round, 1)
    assert.equal(state.seconds, 0)
    assert.equal(secondsUntilShown(state), 120)
    assert.equal(storage.getItem(KEYS.done), '')
  }
})

test('blocked storage falls back to memory for this page', () => {
  const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  const store = makeStore(blocked)
  const state = readState(store)
  assert.equal(secondsUntilShown(state), 45)
  afterClose(state)
  saveState(store, state)
  assert.equal(readState(store).round, 1)
  assert.equal(readState(makeStore(null)).round, 0)
})

test('no card in the PDF reader: the time counts, the card waits for the next page', () => {
  const state = { subscribed: false, round: 0, seconds: 0 }
  const inReader = { visible: true, open: false, hold: true }
  for (let s = 0; s < delayFor(0) + 300; s++) assert.equal(tick(state, inReader), false)
  assert.equal(state.seconds, delayFor(0)) // due, held, not running on
  assert.equal(tick(state, reading), true) // first second on another page
  assert.equal(state.seconds, 0)
  for (const p of ['/arxiv/read', '/en/arxiv/read', '/Introduction-to-Quantitative-Finance/library/read', '/library/read.html']) assert.ok(isReaderPath(p), p)
  for (const p of ['/arxiv/papers', '/arxiv/paper/2612.16415/', '/library/', '/library/code', '/reader']) assert.ok(!isReaderPath(p), p)
})
