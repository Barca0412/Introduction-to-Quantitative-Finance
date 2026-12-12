// Which library reports have reproduction code in the repo (data/library/repro.yaml).
//   reproByReport() -> Map('资料/卖方金工研报/.../x.pdf' -> [{ strategy, codeUrl, sourceUrl }])
//   reproList()     -> every reproduction, for the "研报复现" section of the library page
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { ROOT } from './lib.mjs'
import { codeQuery } from './library_files.mjs'

// The code page on the main site (the GitHub Pages build links there too); the server build's
// pages link to their own copy, see codeLink() in the theme.
const SITE_ORIGIN = (process.env.SITE_URL || 'https://quant.hfthnu.com').replace(/\/$/, '')

export const REPRO_FILE = join(ROOT, 'data', 'library', 'repro.yaml')

export function loadRepro(file = REPRO_FILE) {
  if (!existsSync(file)) return { source: null, items: [] }
  const data = parse(readFileSync(file, 'utf8')) || {}
  const items = (data.items || []).map((it) => ({
    strategy: String(it.strategy),
    section: String(it.section || ''),
    code: String(it.code || ''),
    codeUrl: it.code ? `${SITE_ORIGIN}/library/code${codeQuery(String(it.code))}` : '',
    sourceUrl: String(it.source || ''),
    reports: (it.reports || []).map(String),
    papers: (it.papers || []).map(String),
  }))
  return { source: data.source || null, items }
}

export function reproByReport(file = REPRO_FILE) {
  const map = new Map()
  for (const it of loadRepro(file).items) {
    for (const r of it.reports) {
      if (!map.has(r)) map.set(r, [])
      map.get(r).push({ strategy: it.strategy, code: it.code, codeUrl: it.codeUrl, sourceUrl: it.sourceUrl })
    }
  }
  return map
}

export const reproList = (file = REPRO_FILE) => loadRepro(file).items
