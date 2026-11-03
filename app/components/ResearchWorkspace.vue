<script setup lang="ts">
import type { LearningStore } from '../composables/useLearning'
defineProps<{store:LearningStore}>()
const route = useRoute()
const router = useRouter()
const tabs = [
  { id: 'retrieval', label: '检索对比' },
  { id: 'vision', label: '图片研学' },
  { id: 'agent', label: '专题研读' }
] as const
type ResearchTab = typeof tabs[number]['id']
const validTab = (value: unknown): ResearchTab => tabs.some(t => t.id === value) ? value as ResearchTab : 'retrieval'
const tab = ref<ResearchTab>(validTab(route.query.researchTab))
watch(() => route.query.researchTab, value => { tab.value = validTab(value) })
function selectTab(value: ResearchTab) {
  tab.value = value
  router.replace({ query: { ...route.query, researchTab: value } })
}
async function tabKeydown(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const index = tabs.findIndex(t => t.id === tab.value)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
  const target = tabs[next]!
  selectTab(target.id)
  await nextTick()
  document.getElementById(`${target.id}-tab`)?.focus()
}
</script>
<template>
  <div class="research-workspace"><div class="page-heading"><div><div class="eyebrow">EVIDENCE BEFORE CONFIDENCE</div><h1>证据实验室</h1><p>让检索可比较，让图片可查证，让研读过程有迹可循。</p></div><span class="quiet-tag">个人资料驱动</span></div>
    <div class="filter-tabs research-tabs" role="tablist" aria-label="证据实验室功能" @keydown="tabKeydown">
      <button v-for="item in tabs" :id="`${item.id}-tab`" :key="item.id" :class="{active:tab===item.id}" role="tab" :aria-selected="tab===item.id" :aria-controls="`${item.id}-panel`" :tabindex="tab===item.id?0:-1" @click="selectTab(item.id)">{{item.label}}</button>
    </div>
    <section v-if="tab==='retrieval'" id="retrieval-panel" role="tabpanel" aria-labelledby="retrieval-tab"><RetrievalLab :store="store"/></section><section v-else-if="tab==='vision'" id="vision-panel" role="tabpanel" aria-labelledby="vision-tab"><VisionStudy :store="store"/></section><section v-else id="agent-panel" role="tabpanel" aria-labelledby="agent-tab"><LazyResearchAgent :store="store"/></section>
  </div>
</template>
