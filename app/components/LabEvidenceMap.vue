<script setup lang="ts">
import { liveQuery } from 'dexie'
import type { LearningStore } from '../composables/useLearning'
import { db } from '../lib/database'
import { requestQuiz } from '../lib/quiz-stream'
import { LAB_TARGETS, validateLabDecision, type LabKind, type LabSession } from '../../shared/practice-lab'
import { buildLearningEvidence, type EvidenceNode, type LabMaterialVersion } from '../../shared/lab-evidence'
import type { NextActivity } from '../../shared/lab-observation'

const props = defineProps<{ store: LearningStore; disabled: boolean }>()
const emit = defineEmits<{ open: [session: LabSession]; quiz: [id: string]; source: [id: string]; prepare: [kind: LabKind, materialId?: string] }>()
const courseId = props.store.courseId.value
const nodes = shallowRef<EvidenceNode[]>([])
const versions = shallowRef<LabMaterialVersion[]>([])
const kind = ref<LabKind>('queue')
const focused = ref('')
const limit = ref(8)
const previous = ref('')
const replacement = ref('')
const consent = ref(false)
const busy = ref(false)
const recommending = ref(false)
const error = ref('')
const recommendation = shallowRef<NextActivity>()
const filtered = computed(() => nodes.value.filter(node => node.observation.kind === kind.value))
const selected = computed(() => filtered.value.find(node => node.observation.id === focused.value))
const observations = computed(() => filtered.value.filter(node => node.valid).slice(0, 12).map(node => node.observation))
const statusLabels = { match: '结果一致', difference: '有差异', partial: '部分符合' }
const activityLabels = { experiment: '首次实验', retest: '变式复测', quiz: '练习作答' }
const recommendations = { review: '回看原文', retest: '进行变式验证', explain: '回看作答过程' }
const labels = { source: '预测前查看过原文', unrecorded: '无原文查看记录', 'none-on-page': '实验页未记录查看原文' }
let stop: (() => void) | undefined
let controller: AbortController | undefined
let disposed = false

onMounted(() => {
  const subscription = liveQuery(async () => {
    const [sessions, quizzes, materials, links] = await Promise.all([
      db.labSessions.where('courseId').equals(courseId).toArray(),
      db.quizzes.where('courseId').equals(courseId).toArray(),
      db.materials.where('courseId').equals(courseId).toArray(),
      db.labMaterialVersions.where('courseId').equals(courseId).toArray()
    ])
    const ids = new Set([
      ...sessions.flatMap(session => [...session.sources, ...session.attempts.flatMap(attempt => attempt.search?.sources ?? [])].map(source => source.id)),
      ...quizzes.flatMap(quiz => quiz.questions.flatMap(question => question.evidence.map(source => source.chunkId)))
    ])
    const chunks = (await db.chunks.bulkGet([...ids])).filter(chunk => chunk?.courseId === courseId).flatMap(chunk => chunk ? [chunk] : [])
    return { nodes: buildLearningEvidence(sessions, quizzes, materials, chunks, links), links }
  }).subscribe({
    next: value => {
      nodes.value = value.nodes
      versions.value = value.links
    },
    error: () => { error.value = '读取学习证据失败，请刷新后重试。' }
  })
  stop = () => subscription.unsubscribe()
})
onBeforeUnmount(() => { disposed = true; stop?.(); controller?.abort() })

watch(() => JSON.stringify(observations.value), () => {
  recommendation.value = undefined
  controller?.abort()
})
watch(kind, () => { focused.value = ''; limit.value = 8; consent.value = false; recommendation.value = undefined; controller?.abort() })

async function versionLink() {
  if (busy.value || props.disabled || !previous.value || !replacement.value || previous.value === replacement.value) return
  const ids = [previous.value, replacement.value]
  busy.value = true
  error.value = ''
  try {
    await db.transaction('rw', [db.materials, db.labMaterialVersions], async () => {
      const [oldDoc, newDoc] = await db.materials.bulkGet(ids)
      const links = await db.labMaterialVersions.where('courseId').equals(courseId).toArray()
      if (disposed || props.store.courseId.value !== courseId || oldDoc?.courseId !== courseId || newDoc?.courseId !== courseId) throw new Error('请选择同一学习空间内的两份资料。')
      if (links.some(link => link.previousId === oldDoc.id || link.previousId === newDoc.id)) throw new Error('请选择尚未被替换的资料版本。')
      if (links.some(link => link.replacementId === newDoc.id)) throw new Error('该新版已与一份旧版关联。')
      await db.labMaterialVersions.add({ courseId, previousId: oldDoc.id, replacementId: newDoc.id })
    })
    await props.store.refresh()
    previous.value = ''
    replacement.value = ''
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '资料版本保存失败。'
  } finally { busy.value = false }
}

async function recommend() {
  if (!consent.value || !observations.value.length || busy.value || props.disabled) return
  const input = { mode: 'recommend', observations: observations.value } as const
  const signalController = new AbortController()
  controller = signalController
  recommending.value = true
  busy.value = true
  error.value = ''
  recommendation.value = undefined
  try {
    const output = await requestQuiz(input, signalController.signal, () => {}, '/api/ai/practice-lab') as { decision?: unknown }
    if (disposed || signalController.signal.aborted) return
    const decision = validateLabDecision(output.decision, input)
    if (decision.name === 'recommendActivity') recommendation.value = decision.input
  } catch (cause) {
    if (!disposed && !signalController.signal.aborted) error.value = cause instanceof Error ? cause.message : '建议生成失败。'
  } finally {
    controller = undefined
    recommending.value = false
    busy.value = false
  }
}

async function open(node: EvidenceNode) {
  if (node.observation.activity === 'quiz') { emit('quiz', node.recordId); return }
  try {
    const session = await db.labSessions.get(node.recordId)
    if (disposed) return
    if (session?.courseId !== courseId) throw new Error('这条记录已移除。')
    emit('open', session)
  } catch (cause) {
    if (!disposed) error.value = cause instanceof Error ? cause.message : '无法打开这条记录。'
  }
}
async function followRecommendation() {
  const result = recommendation.value
  if (!result) return
  const relevant = result.observationIds.flatMap(id => filtered.value.filter(item => item.valid && item.observation.id === id))
  const node = (result.action === 'retest' ? relevant.find(item => item.observation.activity === 'experiment') : undefined) ?? relevant[0]
  if (!node) return
  if (result.action === 'review' && node.sources[0]) emit('source', node.sources[0].id)
  else if (result.action === 'explain') await open(node)
  else {
    try {
      const session = node.observation.activity === 'experiment' ? await db.labSessions.get(node.recordId) : undefined
      if (disposed || recommendation.value !== result) return
      if (session?.courseId === courseId && session.attempts.length === 1) {
        emit('open', session)
        return
      }
      const chunk = node.sources[0] ? await db.chunks.get(node.sources[0].id) : undefined
      if (!disposed && recommendation.value === result) emit('prepare', kind.value, chunk?.courseId === courseId ? chunk.documentId : undefined)
    } catch {
      if (!disposed) error.value = '读取建议关联的资料失败。'
    }
  }
}
</script>

<template>
  <section class="lab-card lab-map" aria-labelledby="lab-map-title">
    <div class="lab-card-head">
      <h2 id="lab-map-title">学习证据图</h2>
      <label>概念 <select class="form-input" v-model="kind"><option v-for="(target, value) in LAB_TARGETS" :key="value" :value="value">{{ target.label }}</option></select></label>
    </div>
    <p v-if="error" class="agent-error" role="alert">{{ error }}</p>
    <p v-if="!filtered.length">完成一次理解验证后，可以在这里查看实验、复测和引用同一原文的练习。</p>
    <div v-else class="lab-map-layout">
      <div class="lab-map-nodes" aria-label="学习记录">
        <h3 class="lab-map-concept">{{ LAB_TARGETS[kind].label }}</h3>
        <button v-for="node in filtered.slice(0, limit)" :key="node.observation.id" class="lab-record" type="button"
          :aria-pressed="node.observation.id === focused" @click="focused = node.observation.id">
          <strong>{{ activityLabels[node.observation.activity] }} · {{ statusLabels[node.observation.result] }}</strong>
          <small>{{ node.title }} · {{ new Date(node.date).toLocaleDateString('zh-CN') }}</small>
          <small v-if="!node.valid">原文版本已变更或需要复核</small>
        </button>
        <button v-if="filtered.length > limit" type="button" class="button secondary" @click="limit += 8">查看更多记录</button>
      </div>
      <div v-if="selected" class="lab-map-detail">
        <h3>{{ selected.title }}</h3>
        <p>{{ labels[selected.observation.assistance] }}<template v-if="selected.observation.handwrittenDifference"> · 手写过程有差异</template></p>
        <p v-if="!selected.valid">此记录保留供回顾。请按当前资料重新核对引用和诊断。</p>
        <h4>关联原文</h4>
        <ul>
          <li v-for="source in selected.sources" :key="source.id">
            <button type="button" class="text-button" :disabled="disabled" @click="emit('source', source.id)">{{ source.label }}</button>
          </li>
        </ul>
        <button class="button secondary" type="button" :disabled="disabled" @click="open(selected)">查看原始记录</button>
      </div>
    </div>
    <div v-if="observations.length && store.ai.value.configured" class="lab-predict">
      <label class="lab-consent"><input v-model="consent" type="checkbox" :disabled="busy || disabled"> 同意发送本概念最近的结果摘要</label>
      <div class="lab-replay">
        <button class="button dark" type="button" :disabled="!consent || busy || disabled" @click="recommend">让 Agent 建议下一步</button>
        <button v-if="recommending" class="button secondary" type="button" @click="controller?.abort()">停止</button>
        <span v-if="recommending" role="status">正在整理学习证据</span>
      </div>
      <div v-if="recommendation" class="lab-result">
        <h3>{{ recommendations[recommendation.action] }}</h3><p>{{ recommendation.reason }}</p>
        <button v-for="node in filtered.filter(item => recommendation?.observationIds.includes(item.observation.id))" :key="node.observation.id"
          class="text-button" type="button" @click="focused = node.observation.id">{{ activityLabels[node.observation.activity] }} · {{ node.title }}</button>
        <button class="button secondary" type="button" :disabled="disabled" @click="followRecommendation">打开建议活动</button>
      </div>
    </div>
    <details v-if="store.materials.value.length >= 2 || versions.length" class="lab-version">
      <summary>资料版本</summary>
      <p>关联已上传的旧版与新版。旧引用和诊断保留，重新核对后可在新版建立新记录。</p>
      <ul v-if="versions.length">
        <li v-for="version in versions" :key="version.previousId">
          {{ store.materials.value.find(doc => doc.id === version.previousId)?.name ?? '已移除资料' }} → {{ store.materials.value.find(doc => doc.id === version.replacementId)?.name ?? '已移除资料' }}
        </li>
      </ul>
      <form v-if="store.materials.value.length >= 2" class="lab-predict" @submit.prevent="versionLink">
        <label>旧版资料 <select class="form-input" v-model="previous"><option value="" disabled>请选择</option><option v-for="doc in store.materials.value.filter(doc => !versions.some(link => link.previousId === doc.id))" :key="doc.id" :value="doc.id">{{ doc.name }}</option></select></label>
        <label>新版资料 <select class="form-input" v-model="replacement"><option value="" disabled>请选择</option><option v-for="doc in store.materials.value.filter(doc => !versions.some(link => link.previousId === doc.id))" :key="doc.id" :value="doc.id">{{ doc.name }}</option></select></label>
        <button class="button secondary" type="submit" :disabled="disabled || busy || !previous || !replacement || previous === replacement">确认资料版本</button>
      </form>
    </details>
  </section>
</template>
