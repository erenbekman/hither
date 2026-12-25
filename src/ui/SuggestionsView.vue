<script setup lang="ts">
import { reactive } from 'vue'
import type { Suggestion } from '../core/suggestions'
import type { SuggestionsState } from './suggestions-runtime'
import Banner from './components/Banner.vue'

defineProps<{ state: SuggestionsState }>()
defineEmits<{ close: [suggestion: Suggestion]; folder: [suggestion: Suggestion, path: string] }>()

const paths = reactive<Record<string, string>>({})
</script>

<template>
  <section v-if="state.open.length > 0" class="results" aria-label="Claude actions">
    <article v-for="item in state.open" :key="item.id" class="result">
      <header>
        <span class="title">{{ item.title }}</span>
        <button class="icon-button close" title="Close" :aria-label="`Close ${item.title}`" @click="$emit('close', item)">×</button>
      </header>
      <p v-if="state.busy[item.id]" class="note" role="status">{{ item.action.kind === 'summarize' ? 'Summarizing…' : 'Opening Claude…' }}</p>
      <form v-else-if="state.needsFolder[item.id]" class="folder" @submit.prevent="$emit('folder', item, paths[item.id] ?? '')">
        <label>
          Where is {{ item.action.repo }} on this Mac?
          <input v-model="paths[item.id]" class="text-input" type="text" placeholder="/Users/you/code/repo" />
        </label>
        <button class="button" type="submit">Open in Claude</button>
      </form>
      <Banner v-if="state.errors[item.id]" tone="error" :error="state.errors[item.id]" class="flush" />
      <pre v-if="state.summaries[item.id] && !state.busy[item.id]" class="summary selectable">{{ state.summaries[item.id].text }}</pre>
    </article>
  </section>
</template>

<style scoped>
.results {
  flex: none;
  max-height: 45%;
  overflow-y: auto;
  padding: 8px 8px 0;
}

.result {
  margin-bottom: 6px;
  padding: 9px 10px 10px;
  border-radius: 8px;
  background: var(--fill);
}

header {
  display: flex;
  align-items: center;
  gap: 8px;
}

.title {
  flex: 1;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 600;
}

.close {
  width: 18px;
  height: 18px;
}

.note {
  margin: 4px 0 0;
  color: var(--fg-3);
  font-size: 11.5px;
}

.folder {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  margin-top: 6px;
}

.folder label {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  color: var(--fg-2);
  font-size: 11.5px;
}

.flush {
  margin: 8px 0 0;
}

.summary {
  margin: 6px 0 0;
  font: 12px/1.45 -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
  white-space: pre-wrap;
}
</style>
