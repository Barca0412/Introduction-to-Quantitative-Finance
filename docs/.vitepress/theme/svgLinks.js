// SVG 里的链接补上 pathname（12-30）。
//
// VitePress 1.6 的链接预取（vitepress/dist/client/app/composables/preFetch.js）把页面里所有 <a> 交给
// IntersectionObserver，进入视野时读 link.pathname 去预取那一页。HTML 的 <a> 有 pathname，SVG 里的 <a>
// （SVGAElement）没有，读到 undefined，接着 pathToFile(undefined) 里 .replace 报
// "Cannot read properties of undefined (reading 'replace')"。全景图的论文小方块、研究关系图和影响力图的点
// 都是 SVG 里的站内链接，一进页面就报这条错，同一批里排在后面的链接也不再预取。
// 这里给 SVGAElement 补一个和 HTML 链接一样算法的 pathname，预取照常进行，SVG 链接也能预取到。
export function patchSvgLinkPathname(win = typeof window === 'undefined' ? undefined : window) {
  const proto = win?.SVGAElement?.prototype
  if (!proto || 'pathname' in proto) return false
  Object.defineProperty(proto, 'pathname', {
    configurable: true,
    get() {
      const href = this.href
      const value = typeof href === 'string' ? href : href?.animVal
      try {
        return new URL(value || '', this.baseURI).pathname
      } catch {
        return ''
      }
    },
  })
  return true
}
