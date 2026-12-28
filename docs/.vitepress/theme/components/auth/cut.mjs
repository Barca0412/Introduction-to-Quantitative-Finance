// 登录墙样稿：LoginCut 的两种常用切点，都返回「切点距容器顶部的像素」，量不出来时返回 null。

const topIn = (target, el) => el.getBoundingClientRect().top - target.getBoundingClientRect().top

/** 对齐到内容的上沿，保留前面的标题和说明。 */
export function beforeElement(target, el) {
  return target && el ? topIn(target, el) : null
}

/** 某个元素的下沿（这个元素还能看到，它后面的要登录）。 */
export function afterElement(target, el, gap = 0) {
  if (!target || !el) return null
  return topIn(target, el) + el.getBoundingClientRect().height + gap
}

/**
 * 从页面顶上往下 screens 屏处。给了 snap（选择器）就对齐到离它最近的那一类元素的开头
 * （往上最多 0.35 屏、往下最多 0.25 屏），不把一条内容从中间切开；范围里没有就切在原处。
 */
export function screensFromTop(target, screens, snap = '') {
  if (!target) return null
  const targetTop = target.getBoundingClientRect().top + scrollY
  const want = screens * innerHeight - targetTop
  if (want <= 0) return 0
  if (!snap) return want
  const lo = want - 0.35 * innerHeight
  const hi = want + 0.25 * innerHeight
  let best = null
  for (const el of target.querySelectorAll(snap)) {
    const top = topIn(target, el)
    if (top > 0 && top >= lo && top <= hi && (best === null || Math.abs(top - want) < Math.abs(best - want))) best = top
  }
  return best ?? want
}
