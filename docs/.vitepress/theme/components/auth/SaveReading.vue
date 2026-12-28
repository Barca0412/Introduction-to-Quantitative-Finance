<script setup>
import { computed } from 'vue'
import { Bookmark, BookmarkCheck } from 'lucide-vue-next'
import { useI18n } from '../../i18n/index.js'
import { auth, hasAccount, updateReader } from '../../auth.js'
const props=defineProps({title:String})
const { pick, path, link }=useI18n()
const rows=computed(()=>auth.user?.reading || [])
const href=computed(()=>link(path.value))
const saved=computed(()=>rows.value.some(item=>item.href===href.value))
function toggle() {
  if (!hasAccount.value || !props.title) return
  updateReader({reading:saved.value
    ? rows.value.filter(item=>item.href!==href.value)
    : [{title:props.title,href:href.value}, ...rows.value]})
}
</script>
<template>
  <button type="button" class="save-reading" v-if="hasAccount && title" :aria-pressed="saved" @click="toggle">
    <component :is="saved?BookmarkCheck:Bookmark" :size="16" aria-hidden="true"/>
    {{ saved ? pick('已加入阅读清单','Saved to reading list') : pick('加入阅读清单','Save for later') }}
  </button>
</template>
<style scoped>
.save-reading { display:inline-flex; gap:6px; align-items:center; font:500 14px/1.5 var(--font); color:var(--muted); min-height:40px; margin-top:8px; }
.save-reading:hover,.save-reading[aria-pressed=true] { color:var(--ink); }
</style>
