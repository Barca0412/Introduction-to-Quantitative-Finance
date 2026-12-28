import test from 'node:test'
import assert from 'node:assert/strict'
import { countReading, IDLE_MS } from '../../../docs/.vitepress/theme/loginSchedule.mjs'
import { collectionPath, isCurrentItem, sectionOf } from '../../../docs/.vitepress/theme/sections.mjs'
import { officialConferenceStats } from '../paper_pages.mjs'

test('login timer preserves reading across pages but waits at least 15 seconds on arrival', () => {
  const state = { seconds: 0, round: 0 }, page = { last: 0, round: 0 }
  for (let i = 1; i <= 44; i++) assert.equal(countReading(state, page, '/a', i*1000), false)
  for (let i = 45; i <= 58; i++) assert.equal(countReading(state, page, '/b', i*1000), false)
  assert.equal(countReading(state, page, '/b', 59000), true)
  assert.equal(state.seconds, 0)
})

test('login timer drops stale progress, keeps the dismissal round and holds on refocus', () => {
  const state = { seconds: 119, round: 1 }
  const page = { path: '/', dwell: 45, round: 1, last: 1000 }
  assert.equal(countReading(state, page, '/', 5000), false)
  assert.equal(page.dwell, 1)
  assert.equal(countReading(state, page, '/', 5000+IDLE_MS), false)
  assert.deepEqual(state, { seconds: 1, round: 1 })
  state.seconds = 119
  assert.equal(countReading(state, { last: 0 }, '/', 6000+IDLE_MS), false)
  assert.equal(state.seconds, 1)
})

test('only count distinct papers on official conference lists, including Findings', () => {
  const row = (id, k='conference', s='accepted', o=1, n='ACL') => ({record:{id, v:{k,s,o,n,t:'findings'}}})
  assert.deepEqual(officialConferenceStats([row('a'), row('a'), row('b','conference','published',1,'KDD'),
    row('c','journal'), row('d','workshop'), row('e','conference','accepted',0),
    row('f','conference','submitted'), {record:{id:'g'}}]), {count:2,venues:2})
})

test('detail pages retain the parent collection and section', () => {
  for (const [target, parent, group='research'] of [
    ['/library/code?d=sample','/library/'], ['/library/read?f=资料/x.pdf','/library/'],
    ['/library/read?f=论文/x.pdf','/library/papers'], ['/library/paper/x','/library/papers'],
    ['/library/session?m=afa','/library/conferences'], ['/library/scholars?person=x','/library/scholars'],
    ['/arxiv/nber','/arxiv/'], ['/arxiv/about','/arxiv/'], ['/arxiv/author?id=x','/arxiv/'],
    ['/library/opensource','/library/opensource','open'], ['/tutorials/01-capm-beta/','/tutorials/','open'],
    ['/news/item/x/','/news/','news'],
  ]) {
    const [path,query] = target.split('?')
    assert.equal(sectionOf(path),group,target)
    assert.equal(isCurrentItem(parent, collectionPath(path,query)),true,target)
  }
})
