// Two gates in front of the heavy tools of the hosted endpoint (http.mjs).
//
// The service answers on one thread. Letting a few heavy calls in at a time does not make
// them faster; what the gates do is (the numbers were measured on 2027-01-02: with 4 at a time
// a third fewer heavy calls were answered than with no gate, because a heavy call waits for
// files in between and the thread stood idle; with 16 it was 95%, and memory no higher.
// A line of 100 is 3 to 4 seconds of waiting at most on the test machine.)
//   - tell a caller who cannot be served soon "try again shortly" at once, instead of
//     letting the call wait until something in front of the service gives up, and
//   - bound how many heavy calls hold memory together, and stop taking new ones while
//     the process is close to its memory ceiling.
// A call that is refused here has not been charged: the gates stand before the points.
import v8 from 'node:v8'
import vm from 'node:vm'
import { tools } from './queries.mjs'

/**
 * The heavy tools, in one place. By what one call costs alone on the full data (2027-01-02,
 * 18 datasets and the 200,000-paper index): search_research 110 ms, discover_papers 55 ms,
 * search_meetings 26 ms, search_journal_papers 24 ms, compare_papers 20 ms of the one thread;
 * check_papers and topic_overview for the memory their answers take. A whole conference year
 * or program (a tool's `roster`) is heavy whichever tool lists it.
 * get_paper is not: 7 ms, and the parts it reads are shared between the calls that wait for them.
 */
export const HEAVY = new Set(['discover_papers', 'compare_papers', 'search_research', 'topic_overview', 'check_papers', 'search_journal_papers', 'search_meetings'])

/** Whether this call goes through the gates. `args` are as the caller sent them, not yet checked. */
export function isHeavy(name, args) {
  if (HEAVY.has(name)) return true
  try { return Boolean(tools[name]?.roster?.(args && typeof args === 'object' ? args : {})) } catch { return false }
}

export const BUSY_TEXT = 'The service is busy right now. Nothing was charged for this call. Try again in a few seconds. 服务正忙，这次调用没有扣点，请几秒后再试。'

/** A heavy call that was not taken. `reason`: queue (the line is full), wait (waited too long), memory, stopping, gone (the caller left). */
export class BusyError extends Error {
  constructor(reason, retryAfter = 3) {
    super(BUSY_TEXT)
    this.busy = true; this.reason = reason; this.retryAfter = retryAfter
  }
}

const MB = 1024 * 1024
/** What the memory gate compares: the JavaScript heap in use plus memory outside it (buffers).
 * Not the resident size: that stays up after memory is freed, so a gate on it would stay shut. */
export const memoryUsed = () => { const m = process.memoryUsage(); return m.heapUsed + m.external }

/** A collection on demand, also when Node was started without --expose-gc. null when it cannot be had. */
export function collector() {
  if (typeof globalThis.gc === 'function') return globalThis.gc
  try { v8.setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc'); return typeof gc === 'function' ? gc : null } catch { return null }
}

const whole = (value, fallback, min) => { const n = Number(value); return value !== undefined && value !== '' && Number.isFinite(n) && n >= min ? Math.floor(n) : fallback }
/** Settings from the environment. FPR_MEMORY_GATE_MB unset or 0: no memory gate. */
export function gateConfig(env = process.env) {
  return {
    running: whole(env.FPR_HEAVY_RUNNING, 16, 1),
    queued: whole(env.FPR_HEAVY_QUEUE, 100, 0),
    waitMs: whole(env.FPR_HEAVY_WAIT_MS, 10_000, 0),
    memoryLimit: whole(env.FPR_MEMORY_GATE_MB, 0, 0) * MB,
  }
}

/**
 * `running` heavy calls at a time, `queued` more in line for at most `waitMs`; with
 * `memoryLimit` (bytes) no new heavy call while `memory()` is above it. Above the line the
 * gate first asks for a collection (`gc`, at most once in `gcEveryMs`): what it then reads is
 * what is really held, so the gate opens again as soon as the memory is given back.
 */
export function createGates({ running: max = 16, queued: maxQueued = 100, waitMs = 10_000, memoryLimit = 0, memory = memoryUsed, gc = null, gcEveryMs = 2000, now = () => Date.now() } = {}) {
  let running = 0, stopped = false, peak = 0, lastGc = -Infinity
  const line = []
  const refused = { queue: 0, wait: 0, memory: 0, stopping: 0 }
  const look = () => { const used = memory(); if (used > peak) peak = used; return used }
  function overLine() {
    const used = look()
    if (!memoryLimit || used <= memoryLimit) return false
    if (gc && now() - lastGc >= gcEveryMs) { lastGc = now(); gc(); return look() > memoryLimit }
    return true
  }
  const refuse = (reason, retryAfter) => { refused[reason] += 1; return new BusyError(reason, retryAfter) }
  function release() {
    running -= 1
    while (line.length && running < max) {
      const next = line.shift()
      next.clear()
      if (overLine()) { next.fail(refuse('memory', 5)); continue }
      running += 1
      next.ok(once(release))
    }
  }
  /** Resolves with the function to call when the heavy call is over; rejects with a BusyError. */
  function enter(signal) {
    if (stopped) return Promise.reject(refuse('stopping', 5))
    if (overLine()) return Promise.reject(refuse('memory', 5))
    if (running < max) { running += 1; return Promise.resolve(once(release)) }
    if (line.length >= maxQueued) return Promise.reject(refuse('queue', 3))
    return new Promise((ok, fail) => {
      const waiter = { ok, fail }
      const leave = () => { const at = line.indexOf(waiter); if (at >= 0) line.splice(at, 1); waiter.clear() }
      const timer = setTimeout(() => { leave(); fail(refuse('wait', 3)) }, waitMs)
      // A caller that hung up is taken out of the line: nobody is left to answer.
      const gone = () => { leave(); fail(new BusyError('gone')) }
      waiter.clear = () => { clearTimeout(timer); signal?.removeEventListener('abort', gone) }
      if (signal?.aborted) { clearTimeout(timer); return fail(new BusyError('gone')) }
      signal?.addEventListener('abort', gone, { once: true })
      line.push(waiter)
    })
  }
  /** At the stop of the service: the calls in line are told to come back, and no new one is taken. */
  function stop() {
    stopped = true
    for (const waiter of line.splice(0)) { waiter.clear(); waiter.fail(refuse('stopping', 5)) }
  }
  const state = () => ({ running, queued: line.length, max_running: max, max_queued: maxQueued, wait_ms: waitMs, refused: { ...refused } })
  const memoryState = () => {
    const m = process.memoryUsage()
    const used = look()
    return { rss_mb: Math.round(m.rss / MB), heap_used_mb: Math.round(m.heapUsed / MB), external_mb: Math.round(m.external / MB), used_mb: Math.round(used / MB),
      peak_used_mb: Math.round(peak / MB), peak_rss_mb: Math.round(process.resourceUsage().maxRSS / 1024),
      gate_mb: memoryLimit ? Math.round(memoryLimit / MB) : null }
  }
  return { enter, stop, state, memoryState, sample: look }
}

const once = fn => { let done = false; return () => { if (!done) { done = true; fn() } } }
