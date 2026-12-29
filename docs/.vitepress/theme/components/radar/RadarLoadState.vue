<script setup>
import { watch } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { trackLoadError } from '../../analytics.js'
const { t } = useI18n()
const props = defineProps({ loading: Boolean, error: String, what: { type: String, default: 'radar' } })
watch(() => props.error, (error) => { if (error) trackLoadError(props.what) })
defineEmits(['retry'])
</script>

<template>
  <p v-if="loading" class="radar-load-state" role="status">{{ t('radar.loading') }}</p>
  <div v-else-if="error" class="radar-load-state" role="alert">
    <p>{{ t('radar.loadFailed', { error }) }}</p>
    <button type="button" @click="$emit('retry')">{{ t('radar.retry') }}</button>
  </div>
</template>

<style scoped>
.radar-load-state { padding: 28px 0; color: var(--muted); }
button { margin-top: 12px; padding: 8px 18px; border-radius: var(--radius); background: var(--ink); color: var(--bg); }
</style>
