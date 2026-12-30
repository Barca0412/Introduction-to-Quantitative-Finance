<script setup>
// 读到一处要登录（登录墙样稿，用户 12-27 定）：内容照常显示，到切点为止都能读；切点往下只再露出一段
// （约 0.7 屏），盖半透明毛玻璃，正中是登录表单（LoginCover）；容器在这里截断，再往下滑不动了。
// 网页里的内容一字不少（搜索引擎照常收录），只在浏览器里、没登录时截断。
//
// 用法：<LoginCut :target="容器元素" :cut="() => 距容器顶部的像素" :title :lead />
// 切点由页面自己算，常用的两种在 ./cut.mjs：某个元素的下沿（afterElement）、页面往下 1.5 屏（screensFromTop）。
// 遮罩挂在 body 上、按容器的位置摆，所在页面的样式碰不到表单。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { auth, loadAuth, signedIn } from '../../auth.js'
import LoginCover from './LoginCover.vue'

const props = defineProps({
  target: { type: Object, default: null }, // 被截断的容器
  cut: { type: Function, required: true }, // () => 切点距容器顶部的像素；返回 null 表示还量不出来
  title: { type: String, required: true },
  lead: { type: String, default: '' },
  paused: { type: Boolean, default: false },
  light: { type: Boolean, default: false }, // 蒙得更透（全景图，12-28 用户要求）
})

const locked = computed(() => auth.ready && !signedIn.value)
const box = ref(null) // { top, left, width, height }：遮罩在页面上的位置
let applied = null // 截断前容器自己的 style，登录后还原
let counted = false // 已经记进 auth.cuts
let observers = []
let frame = 0

const bandHeight = () => Math.max(560, Math.round(innerHeight * 0.7))

// 有些页面按屏高截断，会议、日程的链接和按钮不能靠 Tab 从预览下方进入。
// 只管理页面本身尚未设为 inert 的控件，布局变化或登录后恢复。
const muted = new Set()
function syncControls(el, boundary) {
  const next = new Set()
  for (const node of el.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]')) {
    if (!muted.has(node) && node.closest('[inert]')) continue
    const rect = node.getBoundingClientRect()
    if (rect.height && rect.top >= boundary - 1) next.add(node)
  }
  for (const node of muted) {
    if (!next.has(node)) { node.removeAttribute('inert'); muted.delete(node) }
  }
  for (const node of next) {
    if (!muted.has(node)) { node.setAttribute('inert', ''); muted.add(node) }
  }
}

function measure() {
  frame = 0
  const el = props.target
  if (!el || !locked.value) return
  const at = props.cut()
  if (!Number.isFinite(at)) { unclamp(); return }
  const cutY = Math.max(0, Math.round(at))
  const band = bandHeight()
  // 内容本来就没到切点（比如只有几篇论文的场次）：不设墙
  if (applied && el.scrollHeight <= el.clientHeight) el.style.minHeight = applied.minHeight
  if (cutY >= el.scrollHeight - 40) { unclamp(); return }
  if (!applied) {
    applied = { el, maxHeight: el.style.maxHeight, minHeight: el.style.minHeight, overflow: el.style.overflow }
    el.style.overflow = 'clip'
  }
  if (!counted) { counted = true; auth.cuts++ }
  const want = `${cutY + band}px`
  if (el.style.maxHeight !== want) el.style.maxHeight = want
  // A filtered list can have only one row beyond the cut. Reserve space for the whole form.
  if (el.style.minHeight !== want) el.style.minHeight = want
  const rect = el.getBoundingClientRect()
  syncControls(el, rect.top + cutY)
  const next = { top: Math.round(rect.top + scrollY + cutY), left: Math.round(rect.left + scrollX), width: Math.round(rect.width), height: band }
  const now = box.value
  if (!now || now.top !== next.top || now.left !== next.left || now.width !== next.width || now.height !== next.height) box.value = next
}
// 用 setTimeout 不用 requestAnimationFrame：页面在后台时后者不跑，切到前台前一直量不了
const schedule = () => { if (!frame) frame = setTimeout(measure, 40) }

function start() {
  stop()
  const el = props.target
  if (applied && applied.el !== el) unclamp()
  if (!el || !locked.value) return
  measure()
  // 数据晚到、图表画完、字体换上，切点和容器位置都会变：有变化就重新量
  const sizes = new ResizeObserver(schedule)
  sizes.observe(document.body)
  sizes.observe(el)
  const observeChildren = () => { for (const child of el.children) sizes.observe(child) }
  observeChildren()
  const changes = new MutationObserver(() => { observeChildren(); schedule() })
  changes.observe(el, { childList: true, subtree: true })
  observers = [sizes, changes]
  addEventListener('resize', schedule)
  document.fonts?.ready.then(schedule)
}
function stop() {
  for (const o of observers) o.disconnect()
  observers = []
  removeEventListener('resize', schedule)
  if (frame) clearTimeout(frame)
  frame = 0
}
function unclamp() {
  for (const node of muted) node.removeAttribute('inert')
  muted.clear()
  if (applied) {
    const { el, maxHeight, minHeight, overflow } = applied
    Object.assign(el.style, { maxHeight, minHeight, overflow })
  }
  applied = null
  box.value = null
  if (counted) { counted = false; auth.cuts = Math.max(0, auth.cuts - 1) }
}
function release() { stop(); unclamp() }

onMounted(() => { loadAuth(); start() })
watch(() => [props.target, locked.value], () => (locked.value ? start() : release()))
onBeforeUnmount(release)
</script>

<template>
  <Teleport to="body">
    <div v-if="locked && box" class="login-cut" :class="{ 'is-light': light }" :style="{ top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` }">
      <LoginCover v-if="!paused" :title="title" :lead="lead" />
    </div>
  </Teleport>
</template>

<style scoped>
/* 在背景层渐入模糊，预览结束前完全融入页面底色。表单本身始终清晰。 */
.login-cut { position: absolute; z-index: 20;
  --veil: color-mix(in srgb, var(--bg) 78%, transparent);
}
.login-cut::before {
  /* 覆盖容器底部的亚像素取整误差，防止图表在最后一行露出。 */
  content: ''; position: absolute; inset: 0 0 -2px; pointer-events: none;
  background:
    linear-gradient(to bottom, color-mix(in srgb, var(--bg) 24%, transparent), color-mix(in srgb, var(--bg) 46%, transparent) 52%, var(--bg) 96%),
    linear-gradient(to right, transparent, var(--veil) 36%, var(--veil) 64%, transparent);
  backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);
  -webkit-mask-image: linear-gradient(to bottom, transparent, #000 56px); mask-image: linear-gradient(to bottom, transparent, #000 56px); }
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .login-cut::before { background: linear-gradient(to bottom, color-mix(in srgb, var(--bg) 94%, transparent), var(--bg) 90%); }
}
/* 更透的一档：图还能看清形状，只是糊一些；底部仍融入页面底色。 */
.login-cut.is-light { --veil: color-mix(in srgb, var(--bg) 56%, transparent); }
.login-cut.is-light::before {
  background:
    linear-gradient(to bottom, color-mix(in srgb, var(--bg) 8%, transparent), color-mix(in srgb, var(--bg) 26%, transparent) 52%, var(--bg) 98%),
    linear-gradient(to right, transparent, var(--veil) 36%, var(--veil) 64%, transparent);
  backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px); }
/* 正文内的表单到达滚动边界时，把纵向滚动交还给页面。 */
.login-cut :deep(.login-cover) {
  overscroll-behavior-y: auto;
  padding-block-start: 56px; background: none; backdrop-filter: none; -webkit-backdrop-filter: none;
}
</style>
