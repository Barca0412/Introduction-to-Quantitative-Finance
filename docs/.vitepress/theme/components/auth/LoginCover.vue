<script setup>
// 登录遮罩（登录墙样稿）：真实内容照常显示在后面，上面一层半透明毛玻璃（看得出版面，读不了字），
// 正中是登录表单（LoginForm.vue，和整屏登录页同一份）。用户 12-27 定，用在：
//   PDF 阅读页（PdfReader.vue）：盖住阅读区，位置跟着阅读区（absolute）；
//   论文雷达的论文列表（RadarPapers.vue）和按月浏览（RadarArchive.vue）：传 below，
//   从这个元素下沿盖到屏幕底（fixed），页面回到顶上、不能滚；上面的页头、标题露在外面还能点。
//   雷达单篇论文页（RadarPaperPage.vue）也这样，露出标题、作者和机构。
//   这个元素太靠下、下面放不下登录框时（多半是手机），遮罩往上提到刚好放得下，不让登录框被切掉；
//   但不会盖过 keep 这个元素（比如论文标题），还放不下就在遮罩里上下滑。
// 正文表单原位演示验证，登录后保留当前内容的位置。
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { auth } from '../../auth.js'
import { track } from '../../analytics.js'
import LoginForm from './LoginForm.vue'

const props = defineProps({
  title: { type: String, required: true },
  lead: { type: String, default: '' },
  below: { type: Object, default: null }, // 一个元素：给了就盖住它下面的整页
  keep: { type: Object, default: null }, // 一个元素：遮罩往上提时最多提到它的下沿
})
const { t } = useI18n()
const form = ref(null)
const cover = ref(null)
const card = ref(null)
const top = ref(null)
// 地方不够（比如窗口矮，阅读区只有 450px 高）时换紧凑版：内边距和行距收紧，登录框整个放得下，
// 遮罩不会因为多出一截而能上下滚（12-27 用户问「为什么空白的地方能滚、登录框能滚上去」）。
// 紧凑版还放不下才让遮罩里能滚，免得登录框被切掉。每次尺寸变了先按完整版量一次再决定。
const tight = ref(false)
let fitting = false
let again = false // 量的过程中尺寸又变了（比如工具栏刚换行），量完再来一次
let observer = null
let cardH = 0 // 上次量完时卡片的高度；卡片自己变高（字体、表单换步骤）才重量，紧凑模式自己引起的变化不算
async function fit() {
  const el = cover.value
  if (!el || !card.value) return
  if (fitting) { again = true; return }
  fitting = true
  tight.value = false
  await nextTick()
  if (props.below) place()
  const pad = getComputedStyle(el)
  const need = card.value.offsetHeight + parseFloat(pad.paddingTop) + parseFloat(pad.paddingBottom)
  tight.value = need > el.clientHeight + 1
  await nextTick()
  if (props.below) place()
  cardH = card.value?.offsetHeight || 0
  fitting = false
  if (again) { again = false; fit() }
}
defineExpose({ focus: () => form.value?.focus() })

let savedOverflow = null
function place() {
  if (!props.below) return
  const bottom = props.below.getBoundingClientRect().bottom
  let need = 0
  if (cover.value && card.value) {
    const pad = getComputedStyle(cover.value)
    need = card.value.offsetHeight + parseFloat(pad.paddingTop) + parseFloat(pad.paddingBottom)
  }
  const head = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--head-h')) || 0
  const floor = props.keep ? props.keep.getBoundingClientRect().bottom : 0
  top.value = Math.round(Math.max(head, floor, Math.min(bottom, innerHeight - need)))
}
// 刚打开页面时，上面那个元素可能比遮罩晚一步拿到，所以元素一到就锁页面、量位置。
function lockPage() {
  if (!props.below) return
  if (savedOverflow === null) {
    window.scrollTo(0, 0)
    const html = document.documentElement
    savedOverflow = html.style.overflow
    html.style.overflow = 'hidden'
    window.addEventListener('resize', place)
    document.fonts?.ready.then(place) // 字体到了以后标题可能换行，重新量一次
  }
  place()
}
onMounted(() => {
  if (!auth.covers) track('login-wall', { page: location.pathname.slice(0, 120) })  // the wall over a page, once
  auth.covers++
  lockPage()
  fit()
  document.fonts?.ready.then(fit)
  if (typeof ResizeObserver !== 'undefined' && cover.value) { observer = new ResizeObserver((entries) => {
    if (entries.some((e) => e.target === cover.value) || (card.value && card.value.offsetHeight !== cardH)) fit()
  })
  observer.observe(cover.value)
  if (card.value) observer.observe(card.value) }
})
watch(() => props.below, lockPage)
onBeforeUnmount(() => {
  observer?.disconnect()
  auth.covers = Math.max(0, auth.covers - 1)
  if (savedOverflow === null) return
  document.documentElement.style.overflow = savedOverflow
  window.removeEventListener('resize', place)
})
</script>

<template>
  <!-- 盖整页时挂到 body 上，所在页面的样式（比如 .archive p { margin: 0 }）就碰不到表单 -->
  <Teleport to="body" :disabled="!below">
    <div ref="cover" class="login-cover" :class="{ fixed: below, tight }" :style="below && top !== null ? { top: `${top}px` } : undefined">
      <div ref="card" class="lc-card">
        <LoginForm ref="form" tone="site" :title="title" :lead="lead" />
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.login-cover { position: absolute; inset: 0; z-index: 3; display: flex; align-items: center; justify-content: center; overflow-y: auto; overscroll-behavior: contain; padding: 24px 16px;
  background: linear-gradient(to bottom, color-mix(in srgb, var(--bg) 36%, transparent), color-mix(in srgb, var(--bg) 93%, transparent) 34%, var(--bg) 86%);
  backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); }
/* 盖在页头（z-index 35）和手机底部标签栏（40）下面，这两样还能点 */
.login-cover.fixed { position: fixed; inset-block-end: 0; inset-inline: 0; z-index: 30; }
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { .login-cover { background: color-mix(in srgb, var(--bg) 88%, transparent); } }
.login-cover {overflow-x:hidden}
.lc-card {box-sizing:border-box;inline-size:min(440px,100%);margin-block:auto;padding:24px 20px;font-family:var(--font)}
.login-cover.tight:not(.fixed){padding-block:10px}
.tight .lc-card {padding:10px 14px}
.tight .lc-card :deep(.lf-title){font-size:20px}
.tight .lc-card :deep(.lf-lead){font-size:13px;line-height:1.5}
.tight .lc-card :deep(.lf-input),.tight .lc-card :deep(.lf-btn){margin-top:10px;min-height:42px;height:42px}
@media(max-width:760px){.login-cover.fixed{padding-block:12px calc(62px + env(safe-area-inset-bottom))}.lc-card{padding:18px 6px}}
</style>
