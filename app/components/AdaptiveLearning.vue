<script setup lang="ts">
import type { LearningStore } from '../composables/useLearning'
const props = defineProps<{ store: LearningStore; compact?: boolean }>()
const adaptive = useAdaptive(props.store)
const { adjustments, pending, working, notice } = adaptive
const value = ref('还不错')
const text = ref('')
const documentId = ref('')
const saving = ref(false)
const selectedFeedback = computed(() => props.store.events.value.find(e => e.type === 'feedback'))
const total = (tasks: { minutes: number }[]) => tasks.reduce((sum, t) => sum + t.minutes, 0)
const materialName = (id?: string) => id ? props.store.materials.value.find(m => m.id === id)?.name ?? '资料已移除' : '当前空间全部资料'
async function submitFeedback() {
  if (saving.value || working.value) return
  saving.value = true
  try { await props.store.feedback(value.value, text.value, documentId.value); text.value = ''; await adaptive.propose() }
  catch { notice.value = '保存反馈失败，请重试' }
  finally { saving.value = false }
}
watch(() => props.store.courseId.value, () => { documentId.value = ''; text.value = '' })
</script>

<template>
  <section class="adaptive-section">
    <div v-if="!compact" class="review-grid">
      <section class="panel feedback-panel">
        <span class="feature-icon"><Icon name="Leaf" :size="24" /></span>
        <h2>让下一次学习，更适合你</h2>
        <p>选择反馈对应的资料。系统会解释调整依据，确认后才更改计划。</p>
        <label class="field-label" for="feedback-material">这次反馈针对什么？</label>
        <select id="feedback-material" v-model="documentId" class="form-input"><option value="">当前空间全部资料</option><option v-for="material in store.materials.value" :key="material.id" :value="material.id">{{ material.name }}</option></select>
        <div class="feedback-options"><button v-for="option in ['有点吃力','还不错','很有把握']" :key="option" :class="{ selected: value === option }" @click="value = option"><Icon :name="option === '有点吃力' ? 'Target' : option === '还不错' ? 'Leaf' : 'Sparkles'" :size="21" />{{ option }}</button></div>
        <label class="field-label" for="feedback">补充你的感受 <small>选填</small></label>
        <textarea id="feedback" v-model="text" class="form-input" rows="3" maxlength="1000" placeholder="记录需要调整的节奏、任务量或时间…" />
        <button class="button dark" :disabled="saving || working || !store.ready.value" @click="submitFeedback"><Icon :name="saving ? 'LoaderCircle' : 'Check'" :size="16" :class="{ spin: saving }" />记录反馈并查看建议</button>
      </section>
      <section class="panel adaptive-guide">
        <div class="section-title"><h2><Icon name="RefreshCw" :size="18" />计划如何随你调整</h2><span class="status-badge">本地规则</span></div>
        <ol class="adaptive-steps"><li><strong>有点吃力 → 降低负担</strong><p>拆分长任务，降低反馈范围每天的安排量，剩余任务顺延，总时长不变。</p></li><li><strong>还不错 → 保持节奏</strong><p>保留未来安排，将逾期任务重新放入可用时间。</p></li><li><strong>很有把握 → 间隔回顾</strong><p>将未完成任务延后一天，为回顾留出间隔。不等同于判定已经掌握。</p></li></ol>
        <label class="field-label" for="adaptive-budget">每日总时间预算</label><select id="adaptive-budget" v-model.number="store.dailyMinutes.value" class="form-input" :disabled="working"><option :value="25">25 分钟</option><option :value="45">45 分钟</option><option :value="60">60 分钟</option><option :value="90">90 分钟</option></select>
        <p class="adaptive-disclaimer">依据你的自评与真实任务安排，不推测掌握率。规则不依赖模型；AI 分析入口仍保留在下方。</p>
      </section>
    </div>
    <div v-if="notice" class="adaptive-notice" role="status"><Icon name="CircleHelp" :size="18" />{{ notice }}</div>
    <section v-if="pending" class="panel adaptive-proposal">
      <div class="section-title"><h2><Icon name="CalendarDays" :size="19" />学习节奏调整建议</h2><span class="status-badge">待你确认 · 未修改计划</span></div>
      <div class="adaptive-evidence"><span>调整依据</span><strong>{{ pending.feedbackLabel }}</strong><small>{{ materialName(pending.documentId) }} · {{ new Date(pending.createdAt).toLocaleString('zh-CN') }}</small></div>
      <p class="adaptive-reason">{{ pending.reason }}</p>
      <div class="adaptive-rule-tags"><span v-for="rule in pending.rules" :key="rule"><Icon name="Check" :size="12" />{{ rule }}</span></div>
      <div class="adaptive-comparison"><section><h3>调整前 <span>{{ pending.before.length }} 项 · {{ total(pending.before) }} 分钟</span></h3><div v-for="task in pending.before" :key="task.id" class="adaptive-task"><strong>{{ task.title }}</strong><small>{{ task.date }} · {{ task.minutes }} 分钟</small></div></section><section><h3>调整后 <span>{{ pending.after.length }} 项 · {{ total(pending.after) }} 分钟</span></h3><div v-for="task in pending.after" :key="task.id" class="adaptive-task"><strong>{{ task.title }}</strong><small>{{ task.date }} · {{ task.minutes }} 分钟</small></div></section></div>
      <div class="draft-footer"><span>只替换以上未完成任务，其他任务保留。</span><div><button class="button secondary" :disabled="working" @click="adaptive.dismiss(pending)">保留原计划</button><button class="button dark" :disabled="working || store.busy.value" @click="adaptive.apply(pending)"><Icon name="Check" :size="15" />确认调整计划</button></div></div>
    </section>
    <section v-else class="panel adaptive-empty"><div><span class="feature-icon"><Icon name="Leaf" :size="21" /></span><h3>{{ selectedFeedback ? '让反馈，变成下一步行动' : '还没有调整依据' }}</h3><p>{{ selectedFeedback ? '根据最新反馈生成建议，先查看变化，再决定是否接受。' : '先建立学习计划，再记录一次与资料关联的反馈。' }}</p></div><button class="button secondary" :disabled="working || !selectedFeedback" @click="adaptive.propose"><Icon name="RefreshCw" :size="15" />生成调整建议</button></section>
    <section v-if="adjustments.some(a => a.status !== 'pending')" class="panel adjustment-history"><div class="section-title"><h2>计划调整记录</h2><span class="muted">保留原因与操作历史</span></div><details v-for="item in adjustments.filter(a => a.status !== 'pending').slice(0,10)" :key="item.id" class="adjustment-record"><summary><span>{{ item.feedbackLabel }}</span><small>{{ item.status === 'applied' ? '已采用' : item.status === 'undone' ? '已撤销' : '已保留原计划' }} · {{ new Date(item.createdAt).toLocaleDateString('zh-CN') }}</small><Icon name="ChevronDown" :size="14" /></summary><p>{{ item.reason }}</p><p>涉及 {{ item.before.length }} → {{ item.after.length }} 项任务，总时长 {{ total(item.before) }} 分钟。</p><button v-if="item.status === 'applied'" class="button secondary" :disabled="working" @click="adaptive.undo(item)"><Icon name="RotateCcw" :size="14" />撤销这次调整</button><small class="undo-hint">调整后如已完成、删除或修改任务，将阻止撤销，避免覆盖新进度。</small></details></section>
  </section>
</template>
