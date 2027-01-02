import test from 'node:test'
import assert from 'node:assert/strict'

// A browser stand-in: one listener slot, session storage, a reload counter.
function fakeBrowser({ storage = true } = {}) {
  const listeners = {}
  const store = new Map()
  const page = { reloads: 0 }
  globalThis.window = { addEventListener: (type, fn) => { listeners[type] = fn } }
  globalThis.location = { pathname: '/library/reports', search: '?q=1', reload: () => { page.reloads += 1 } }
  globalThis.sessionStorage = storage
    ? { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) }
    : { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  const fire = () => { const e = { prevented: false, preventDefault() { this.prevented = true } }; listeners['vite:preloadError'](e); return e }
  return { page, fire }
}

test('a script missing after a release reloads the page once, not in a loop', async () => {
  const { installStaleBuildReload } = await import(`../../../docs/.vitepress/theme/staleBuild.js?${Date.now()}`)
  const { page, fire } = fakeBrowser()
  installStaleBuildReload()
  assert.equal(fire().prevented, true)
  assert.equal(page.reloads, 1)
  assert.equal(fire().prevented, false) // the same address failing again: the error is left alone
  assert.equal(page.reloads, 1)
  location.pathname = '/arxiv/' // another page may reload once too
  fire()
  assert.equal(page.reloads, 2)
})

test('without session storage the page is never reloaded', async () => {
  const { installStaleBuildReload } = await import(`../../../docs/.vitepress/theme/staleBuild.js?${Date.now()}b`)
  const { page, fire } = fakeBrowser({ storage: false })
  installStaleBuildReload()
  assert.equal(fire().prevented, false)
  assert.equal(page.reloads, 0)
})
