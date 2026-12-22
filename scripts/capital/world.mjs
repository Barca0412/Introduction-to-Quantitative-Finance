// 资本页世界地图的底图：把 world-atlas 的 countries-110m.json（Natural Earth 1:110m 国界，公有领域；
// world-atlas © Michael Bostock，ISC 许可）按 Natural Earth 投影转成一条 SVG 路径，去掉南极洲，
// 再把每个地区代码的落点（金融中心或国土中部）换算到同一坐标，写进 data/capital/world.json。
// 底图很少变，只在换数据或加地区时手动跑一次：
//   node scripts/capital/world.mjs /path/to/countries-110m.json
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { regions } from '../../docs/.vitepress/theme/components/capital/capital.mjs'

const OUT = fileURLToPath(new URL('../../data/capital/world.json', import.meta.url))
const W = 1000

// 每个地区代码的落点：[纬度, 经度]。国土大的取国土中部，其余取主要金融城市。
const POINTS = {
  US: [39, -98], CA: [53, -100], MX: [23.6, -102.5], BR: [-12, -51], AR: [-36, -64], CL: [-33.4, -70.6], CO: [4.6, -74.1],
  PE: [-10, -75.5], UY: [-32.8, -56], PR: [18.2, -66.5], KY: [19.3, -81.3],
  GB: [51.5, -0.1], IE: [53.3, -7.9], FR: [46.6, 2.4], DE: [51, 10.2], NL: [52.2, 5.3], BE: [50.6, 4.6], LU: [49.7, 6.1],
  CH: [46.8, 8.2], AT: [47.6, 14.1], IT: [42.8, 12.5], ES: [40.2, -3.7], PT: [39.6, -8], SE: [62, 15], NO: [61, 9],
  DK: [56, 9.5], FI: [63, 26], EE: [58.7, 25.5], LT: [55.3, 23.9], PL: [52, 19.4], CZ: [49.8, 15.5], HU: [47.2, 19.4],
  RO: [45.9, 24.9], BG: [42.7, 25.5], GR: [39.1, 22], MD: [47.2, 28.5], UA: [49, 31.4], TR: [39, 35],
  IL: [31.5, 34.9], AE: [24, 54.4], QA: [25.3, 51.2], BH: [26, 50.6], OM: [21, 57], SA: [24, 45],
  MA: [31.8, -7.1], TN: [34, 9.5], EG: [27, 30], GH: [7.9, -1], NG: [9, 8], KE: [0, 38], ZM: [-13.1, 27.8], ZA: [-29, 24],
  IN: [22, 79], PK: [30, 69.3], UZ: [41.4, 64.6], KZ: [48, 67], MN: [46.9, 103.8], CN: [34, 108], HK: [22.3, 114.2],
  MO: [22.2, 113.5], TW: [23.7, 121], JP: [36.2, 138.3], KR: [36.5, 127.8], SG: [1.35, 103.8], MY: [3.1, 101.7],
  TH: [15.8, 101], VN: [16, 107.8], PH: [12.9, 121.8], ID: [-2, 118], AU: [-25.3, 133.8], NZ: [-41, 174],
}

// Natural Earth I 投影（Šavrič 等 2011 的多项式），输入弧度，输出单位坐标。
function project(lon, lat) {
  const l = (lon * Math.PI) / 180, p = (lat * Math.PI) / 180, p2 = p * p, p4 = p2 * p2
  return [
    l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4))),
    p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4))),
  ]
}

const file = process.argv[2]
if (!file) throw new Error('usage: node scripts/capital/world.mjs countries-110m.json')
const topo = JSON.parse(readFileSync(file, 'utf8'))
const missing = Object.keys(regions).filter((r) => !POINTS[r])
if (missing.length) throw new Error('no map point for region ' + missing.join(', '))

// TopoJSON：弧线是量化后的增量坐标，先还原成经纬度。
const [sx, sy] = topo.transform.scale, [tx, ty] = topo.transform.translate
const arcs = topo.arcs.map((arc) => {
  let x = 0, y = 0
  return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * sx + tx, y * sy + ty] })
})
const ring = (ids) => ids.flatMap((i, k) => {
  const a = i >= 0 ? arcs[i] : [...arcs[~i]].reverse()
  return k ? a.slice(1) : a
})
const rings = []
for (const g of topo.objects.countries.geometries) {
  if (g.id === '010') continue // 南极洲
  const polys = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []
  for (const poly of polys) for (const r of poly) rings.push(ring(r))
}

// 先投影求范围，再缩放到宽 W。
const unit = rings.map((r) => r.map(([lon, lat]) => project(lon, lat)))
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
for (const r of unit) for (const [x, y] of r) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y) }
const k = W / (maxX - minX)
const H = Math.ceil((maxY - minY) * k)
const at = ([x, y]) => [Math.round((x - minX) * k), Math.round((maxY - y) * k)]
// 整数坐标、相对位移，太小的岛（外框不到 2 像素）不画，路径控制在几十 KB。
let d = ''
for (const r of unit) {
  const pts = r.map(at)
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1])
  if (Math.max(...xs) - Math.min(...xs) < 2 && Math.max(...ys) - Math.min(...ys) < 2) continue
  let last = null
  pts.forEach((pt, i) => {
    const jump = i && Math.abs(r[i][0] - r[i - 1][0]) > (maxX - minX) / 2 // 跨过 180 度经线的线段不连
    if (i === 0 || jump) d += 'M' + pt[0] + ' ' + pt[1]
    else if (pt[0] !== last[0] || pt[1] !== last[1]) d += 'l' + (pt[0] - last[0]) + ' ' + (pt[1] - last[1])
    else return
    last = pt
  })
  d += 'z'
}
const points = Object.fromEntries(Object.entries(POINTS).filter(([r]) => regions[r]).map(([r, [lat, lon]]) => [r, at(project(lon, lat))]))

// 欧洲放大图：放大范围是经度 -12～33、纬度 35～63 投影后的外框；放大图摆在南太平洋那块空海面上（左下角）。
const EUROPE = { lon: [-12, 33], lat: [35, 63] }
let bx = [Infinity, -Infinity], by = [Infinity, -Infinity]
for (let lon = EUROPE.lon[0]; lon <= EUROPE.lon[1]; lon += 0.5) for (let lat = EUROPE.lat[0]; lat <= EUROPE.lat[1]; lat += 0.5) {
  const [x, y] = at(project(lon, lat))
  bx = [Math.min(bx[0], x), Math.max(bx[1], x)]; by = [Math.min(by[0], y), Math.max(by[1], y)]
}
const box = [bx[0], by[0], bx[1] - bx[0], by[1] - by[0]]
const insetW = 250, insetH = Math.round((insetW * box[3]) / box[2])
const europe = { box, inset: [8, H - insetH - 8, insetW, insetH] }
writeFileSync(OUT, JSON.stringify({
  source: 'Natural Earth 1:110m countries (public domain), via world-atlas 2.0.2 © Michael Bostock (ISC); Natural Earth projection; Antarctica removed',
  width: W, height: H, land: d, points, europe,
}) + '\n')
console.log('europe box', box, 'inset', europe.inset)
console.log(`world.json: ${W}×${H}, ${rings.length} rings, path ${(d.length / 1024).toFixed(1)} KB, ${Object.keys(points).length} points`)
