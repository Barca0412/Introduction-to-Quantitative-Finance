// Build-time counts and file indexes. Never copies the design preview's snapshots.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from '../../../scripts/site/lib.mjs'
import { libraryPdfs } from '../../../scripts/site/library_index.mjs'
import { LOCALES } from '../locales.mjs'
import { parse } from 'yaml'
// The open-source projects (资料库「开源项目」, data/library/opensource.yaml): entries per category
// name in each language ({ name: count }), for the home page.
const opensourceFile = join(ROOT, 'data/library/opensource.yaml')
function opensourceCategories() {
 const data = parse(readFileSync(opensourceFile, 'utf8')) || {}
 const count = (id) => (data.items || []).filter(it => it.category === id).length
 const cats = (data.categories || []).filter(c => count(c.id))
 return Object.fromEntries(LOCALES.map(l => [l.code, Object.fromEntries(cats.map(c => [c[l.code] || c.en || c.zh, count(c.id)]))]))
}
// PDFs in a library folder, counted the way the library page lists them: the committed ones plus
// those kept outside Git (data/library/external.json), which deploys no longer download.
const pdfCount = (top) => libraryPdfs(top).length
export default {
 watch: ['../../../data/library/opensource.yaml', '../../resources/method-*.md', '../../../资料/卖方金工研报/**/*.pdf', '../../../论文/**/*.pdf', '../../../data/library/external.json'],
 load() {
  const resourceCategoriesByLocale = opensourceCategories()
  // resourceCategories: the Chinese names (the home page's fallback); per language above.
  const resourceCategories = resourceCategoriesByLocale.zh || {}
  const counts = Object.values(resourceCategories)
  return {resources:counts.reduce((a,b)=>a+b,0),categories:counts.length,resourceCategories,resourceCategoriesByLocale,methods:readdirSync(join(ROOT,'docs/resources')).filter(f=>/^method-.*\.md$/.test(f)).length,reports:{count:pdfCount('资料/卖方金工研报/')},papers:{count:pdfCount('论文/')}}
 }
}
