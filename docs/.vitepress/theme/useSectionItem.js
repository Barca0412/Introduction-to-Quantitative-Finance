import { computed, onMounted, ref, watch } from 'vue'
import { collectionPath, isCurrentItem } from './sections.mjs'

// The header, section bar and mobile menu must agree on a detail page's parent.
export function useSectionItem(path) {
  const search = ref('')
  const update = () => { search.value = location.search }
  onMounted(update)
  watch(path, update, { flush: 'post' })
  const parent = computed(() => collectionPath(path.value, search.value))
  return href => isCurrentItem(href, parent.value)
}
