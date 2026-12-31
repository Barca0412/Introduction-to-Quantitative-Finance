<script setup>
// A title with the words of a list's search query marked (pageSearch.mjs). Plain text, no v-html.
import { computed } from 'vue'
import { markParts, markWords } from '../pageSearch.mjs'

const props = defineProps({ text: { type: String, default: '' }, q: { type: String, default: '' } })
const parts = computed(() => (props.q.trim() ? markParts(props.text, markWords(props.q)) : [{ text: props.text, hit: false }]))
</script>

<template><template v-for="(part, i) in parts" :key="i"><mark v-if="part.hit" class="search-mark">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></template>

<style>
.search-mark { padding: 0 1px; border-radius: 2px; background: var(--accent); color: var(--accent-ink); }
</style>
