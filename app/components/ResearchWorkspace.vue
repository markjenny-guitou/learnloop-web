<script setup lang="ts">
import type { LearningStore } from '../composables/useLearning'
defineProps<{store:LearningStore}>()
const tab=ref<'retrieval'|'vision'>('retrieval')
</script>
<template>
  <div class="research-workspace"><div class="page-heading"><div><div class="eyebrow">EVIDENCE BEFORE CONFIDENCE</div><h1>证据实验室</h1><p>让检索可比较，让图片可查证，让每次判断有迹可循。</p></div><span class="quiet-tag">个人资料驱动</span></div>
    <div class="filter-tabs research-tabs" role="tablist" aria-label="证据实验室功能"><button id="retrieval-tab" :class="{active:tab==='retrieval'}" role="tab" :aria-selected="tab==='retrieval'" aria-controls="retrieval-panel" @click="tab='retrieval'">检索对比</button><button id="vision-tab" :class="{active:tab==='vision'}" role="tab" :aria-selected="tab==='vision'" aria-controls="vision-panel" @click="tab='vision'">图片研学</button></div>
    <section v-if="tab==='retrieval'" id="retrieval-panel" role="tabpanel" aria-labelledby="retrieval-tab"><RetrievalLab :store="store"/></section><section v-else id="vision-panel" role="tabpanel" aria-labelledby="vision-tab"><VisionStudy :store="store"/></section>
  </div>
</template>
