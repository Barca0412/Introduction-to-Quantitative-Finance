import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vitepress'

// 手机底栏（TabBar.vue）用：宽度跨过 760px 时收起「更多」卡片。只在切换布局时收起，浏览器地址栏伸缩不影响已打开的菜单。
export function useResponsiveMenu(tools) {
  const route = useRoute()
  const open = ref(false)
  const close = () => {
    open.value = false
    if (tools?.value) tools.value.open = false
  }
  watch(() => route.path, close)
  const layouts = []
  onMounted(() => {
    for (const width of [760]) {
      const query = window.matchMedia(`(max-width: ${width}px)`)
      query.addEventListener('change', close)
      layouts.push(query)
    }
  })
  onUnmounted(() => {
    for (const query of layouts) query.removeEventListener('change', close)
  })
  function toggle() {
    if (open.value) close()
    else open.value = true
  }
  return { open, close, toggle }
}
