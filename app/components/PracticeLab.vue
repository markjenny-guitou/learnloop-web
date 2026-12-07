<script setup lang="ts">
import type { LearningStore } from '../composables/useLearning'
import type { Chunk } from '../../shared/types'
import { LAB_TARGETS, type LabConfig, type LabKind, type LabPrediction, type LabSource } from '../../shared/practice-lab'
import { db } from '../lib/database'
import { compareHandwriting } from '../../shared/lab-evidence'

const props = defineProps<{ store: LearningStore }>()
const emit = defineEmits<{ navigate: [view: string]; source: [chunk: Chunk]; quiz: [id: string] }>()
const {
  selected, kind, consent, current, proposal, history, busy, progress, error, attempt, last,
  pendingQuestion, pendingReview, canGuide, prepare, accept, submit, guide, answer,
  markReviewed, saveHandwriting, retest, open, openSource, stop
} = usePracticeLab(props.store)
const { currentMaterials: materials, ai, modelPending, supersededIds } = props.store
const statuses = {
  changed: '操作成功', blocked: '操作受阻', found: '找到目标', narrowed: '继续缩小区间', exhausted: '区间已空'
}
const actions = {
  searchLabSource: '查找原文', askLearner: '追问', reviewLabSource: '核对原文',
  offerRetest: '建议变式复测', finishLab: '本轮反馈'
}
const state = ref<'before' | 'after'>('before')
const simulation = ref<HTMLElement>()
const status = ref<LabPrediction['status']>()
const first = ref<number>()
const second = ref<number>()
const explanation = ref('')
const response = ref('')
const activePointer = ref<'first' | 'second'>('first')
const consultedSource = ref(false)
const showEvidence = ref(false)
const showHandwriting = ref(false)
const savedHandwriting = computed(() => current.value?.attempts.map(run =>
  run.handwriting ? compareHandwriting(run.config, run.handwriting) : []) ?? [])
const config = computed(() => attempt.value?.config ?? proposal.value?.attempts[0]?.config)
const currentRun = computed(() => current.value?.attempts.length ?? 0)
const initial = computed(() => config.value?.kind === 'queue'
  ? [config.value.front, config.value.rear] : config.value ? [config.value.left, config.value.right] : [])
const shown = computed(() => state.value === 'after' && attempt.value?.actual
  ? [attempt.value.actual.first, attempt.value.actual.second] : initial.value)
const options = computed<LabPrediction['status'][]>(() => config.value?.kind === 'queue' ? ['changed', 'blocked'] : ['found', 'narrowed', 'exhausted'])
const cells = computed(() => config.value?.kind === 'queue' ? Array.from({ length: config.value.size }, () => null) : config.value?.values ?? [])
const sources = computed(() => {
  const records = current.value ?? proposal.value
  return records ? [...new Map([...records.sources, ...records.attempts.flatMap(item => item.search?.sources ?? [])].map(source => [source.id, source])).values()] : []
})
const reviewSource = computed(() => {
  const action = last.value
  return action?.name === 'reviewLabSource' ? sources.value.find(source => source.id === action.input.evidenceId) : undefined
})

watch([() => current.value?.id, currentRun], () => {
  showHandwriting.value = false
  state.value = 'before'
  status.value = undefined
  first.value = undefined
  second.value = undefined
  explanation.value = ''
  activePointer.value = 'first'
  consultedSource.value = false
})
watch(() => last.value?.id, () => { response.value = '' })
watch(() => attempt.value?.actual, actual => { if (actual) state.value = 'after' })
function sourceClick(source: LabSource) {
  if (current.value && !attempt.value?.actual) consultedSource.value = true
  void openSource(source, chunk => emit('source', chunk))
}
async function openEvidenceSource(id: string) {
  const courseId = props.store.courseId.value
  const chunk = await db.chunks.get(id)
  if (props.store.courseId.value !== courseId) return
  if (chunk?.courseId === courseId) emit('source', chunk)
  else error.value = '来源资料已移除。'
}
function prepareFromEvidence(target: LabKind, materialId?: string) {
  open()
  showEvidence.value = false
  kind.value = target
  selected.value = materialId ?? ''
}
async function replay(next: 'before' | 'after') {
  state.value = next
  await nextTick()
  simulation.value?.focus()
  simulation.value?.scrollIntoView({ block: 'nearest' })
}
function recordSource(event: Event) {
  if ((event.target as HTMLDetailsElement).open && !attempt.value?.actual) consultedSource.value = true
}
function setPointer(index: number) {
  if (activePointer.value === 'first') {
    first.value = index
    activePointer.value = 'second'
  } else second.value = index
}
function submitPrediction() {
  if (status.value && Number.isInteger(first.value) && Number.isInteger(second.value)) {
    void submit({ status: status.value, first: first.value!, second: second.value! }, explanation.value, consultedSource.value)
  }
}
function description(value: LabConfig) {
  return value.kind === 'queue'
    ? `数组长度 ${value.size} · front ${value.front} · rear ${value.rear} · ${value.operation === 'enqueue' ? '入队' : '出队'}一次`
    : `有序数组 [${value.values.join(', ')}] · 闭区间 [${value.left}, ${value.right}] · 目标 ${value.target}`
}
function outcome(value: LabPrediction) { return `${statuses[value.status]} · [${value.first}, ${value.second}]` }
function matches(item: NonNullable<typeof attempt.value>) {
  return item.prediction?.status === item.actual?.status && item.prediction?.first === item.actual?.first && item.prediction?.second === item.actual?.second
}
function occupied(index: number, value: LabConfig, start: number, end: number) {
  if (value.kind === 'binary') return index >= start && index <= end
  return (index - start + value.size) % value.size < (end - start + value.size) % value.size
}
</script>

<template>
  <div class="practice-lab">
    <div class="page-heading">
      <div><h1>理解验证</h1><p>先预测下一步，再运行实验。用操作结果和讲义核对你的解释。</p></div>
      <div class="lab-replay">
        <button class="button secondary" type="button" :aria-pressed="showEvidence" :disabled="!!busy" @click="showEvidence = !showEvidence">{{ showEvidence ? '返回实验' : '学习证据图' }}</button>
        <button v-if="current && !showEvidence" class="button secondary" type="button" :disabled="!!busy" @click="open()">新建实验</button>
      </div>
    </div>
    <p v-if="error" class="agent-error" role="alert">{{ error }}</p>
    <div v-if="busy" class="lab-progress" role="status">
      {{ busy }}<span v-if="progress"> · 正在接收模型决策</span>
      <button v-if="busy.includes('Agent') || busy.includes('查找') || busy.includes('提取')" class="button secondary" type="button" @click="stop">停止</button>
    </div>

    <LazyLabEvidenceMap v-if="showEvidence" :store="store" :disabled="!!busy"
      @open="open($event); showEvidence = false" @quiz="emit('quiz', $event)"
      @source="openEvidenceSource" @prepare="prepareFromEvidence" />

    <div v-else-if="!current" class="lab-start">
      <form class="lab-card" @submit.prevent="prepare">
        <h2>准备实验</h2>
        <p v-if="!materials.length">先上传一份包含实验初始状态和操作约定的讲义。</p>
        <button v-if="!materials.length" type="button" class="button dark" @click="emit('navigate', 'materials')">前往我的资料</button>
        <template v-else>
          <label for="lab-material">来源资料</label>
          <select class="form-input" id="lab-material" v-model="selected" :disabled="!!busy">
            <option value="" disabled>请选择一份资料</option>
            <option v-for="item in materials" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
          <label for="lab-kind">实验类型</label>
          <select class="form-input" id="lab-kind" v-model="kind" :disabled="!!busy">
            <option value="queue">{{ LAB_TARGETS.queue.label }} · 预留空位</option>
            <option value="binary">{{ LAB_TARGETS.binary.label }} · 闭区间</option>
          </select>
          <button v-if="!ai.configured && !modelPending" class="button secondary" type="button" @click="emit('navigate', 'settings')">前往设置连接模型</button>
          <p v-else-if="modelPending" role="status">正在检查模型配置…</p><label v-else class="lab-consent"><input v-model="consent" type="checkbox" :disabled="!!busy"> 同意发送所选资料的相关片段给模型</label>
          <button class="button dark" type="submit" :disabled="!selected || !consent || !ai.configured || !!busy">从资料准备实验</button>
        </template>
      </form>
      <section v-if="proposal && config" class="lab-card">
        <h2>核对实验条件</h2>
        <p class="lab-config">{{ description(config) }}</p>
        <p>展开来源，对照讲义确认初始状态和实验约定。</p>
        <details v-for="source in sources" :key="source.id">
          <summary>{{ source.heading || source.name }} · 第 {{ source.page }} 页</summary>
          <p class="lab-quote">{{ source.quote }}</p>
          <button class="button secondary" type="button" :disabled="!!busy" @click="sourceClick(source)">定位原文</button>
        </details>
        <button class="button dark" type="button" :disabled="!!busy" @click="accept">条件与原文一致，开始实验</button>
      </section>
      <section v-else-if="history.length" class="lab-card">
        <h2>实验记录</h2>
        <button v-for="session in history" :key="session.id" class="lab-record" type="button" :disabled="!!busy" @click="open(session)">
          <span>{{ session.title }}</span>
          <small>{{ session.sources[0]?.name }} · {{ new Date(session.updatedAt).toLocaleString('zh-CN') }}</small>
        </button>
      </section>
    </div>

    <div v-else-if="attempt && config" class="lab-workspace">
      <section ref="simulation" class="lab-card lab-simulation" tabindex="-1" aria-labelledby="lab-simulation-title">
        <div class="lab-card-head">
          <h2 id="lab-simulation-title">{{ current.title }}</h2>
          <span class="lab-badge">{{ currentRun > 1 ? '变式复测' : '首次验证' }}</span>
        </div>
        <p class="lab-config">{{ description(config) }}</p>
        <p v-if="supersededIds.has(current.materialId)" class="form-help">历史版本记录。使用新版资料开始新实验。</p>
        <p v-if="currentRun > 1">本轮调整了{{ config.kind === 'queue' ? '初始 rear' : '目标值' }}。请先提交新的预测。</p>
        <div v-if="attempt.actual" class="lab-replay" aria-label="实验回放">
          <button class="button secondary" type="button" :aria-pressed="state === 'before'" @click="state = 'before'">初始状态</button>
          <button class="button secondary" type="button" :aria-pressed="state === 'after'" @click="state = 'after'">执行结果</button>
        </div>
        <ol class="lab-cells" aria-label="数组状态">
          <li v-for="(cell, index) in cells" :key="index" :class="{ occupied: occupied(index, config, shown[0]!, shown[1]!) }">
            <button v-if="!attempt.actual" type="button" class="lab-cell-choice" :aria-label="`将当前预测指针放在下标 ${index}`" :disabled="!!busy" @click="setPointer(index)">
              <small>{{ index }}</small><strong>{{ cell ?? (occupied(index, config, shown[0]!, shown[1]!) ? '●' : '·') }}</strong>
            </button>
            <template v-else><small>{{ index }}</small><strong>{{ cell ?? (occupied(index, config, shown[0]!, shown[1]!) ? '●' : '·') }}</strong></template>
            <span>{{ [index === shown[0] ? (config.kind === 'queue' ? 'front' : 'left') : '', index === shown[1] ? (config.kind === 'queue' ? 'rear' : 'right') : ''].filter(Boolean).join(' / ') }}</span>
          </li>
        </ol>
        <p v-if="state === 'after' && attempt.actual" class="lab-config" aria-live="polite">{{ outcome(attempt.actual) }}</p>
        <form v-if="!attempt.actual" class="lab-predict" @submit.prevent="submitPrediction">
          <h3>预测执行结果</h3>
          <p>当前选择 {{ config.kind === 'queue' ? (activePointer === 'first' ? 'front' : 'rear') : (activePointer === 'first' ? 'left' : 'right') }}。可点击数组下标，也可直接输入。</p>
          <label for="lab-status">操作结果</label>
          <select class="form-input" id="lab-status" v-model="status" required>
            <option :value="undefined" disabled>选择结果</option>
            <option v-for="value in options" :key="value" :value="value">{{ statuses[value] }}</option>
          </select>
          <div class="lab-pointers">
            <label>{{ config.kind === 'queue' ? '操作后的 front' : '执行后的 left' }}<input v-model.number="first" type="number" class="form-input" min="0" :max="config.kind === 'queue' ? config.size - 1 : config.values.length" step="1" required @focus="activePointer = 'first'"></label>
            <label>{{ config.kind === 'queue' ? '操作后的 rear' : '执行后的 right' }}<input v-model.number="second" type="number" class="form-input" :min="config.kind === 'queue' ? 0 : -1" :max="(config.kind === 'queue' ? config.size : config.values.length) - 1" step="1" required @focus="activePointer = 'second'"></label>
          </div>
          <label for="lab-explanation">你是怎么判断的？ <small>选填</small></label>
          <textarea class="form-input" id="lab-explanation" v-model="explanation" rows="2" maxlength="600" />
          <button class="button dark" type="submit" :disabled="!!busy">提交预测并执行</button>
        </form>
        <div v-else-if="attempt.prediction" class="lab-result">
          <h3>{{ matches(attempt) ? '预测与执行结果一致' : '预测与执行结果有差异' }}</h3>
          <dl><dt>你的预测</dt><dd>{{ outcome(attempt.prediction) }}</dd><dt>程序执行</dt><dd>{{ outcome(attempt.actual) }}</dd></dl>
          <p v-if="attempt.explanation">你的解释：{{ attempt.explanation }}</p>
        </div>
      </section>

      <aside class="lab-card lab-coach" aria-labelledby="lab-coach-title">
        <h2 id="lab-coach-title">原文与辅导</h2>
        <details v-for="source in sources" :key="source.id" :open="reviewSource?.id === source.id ? true : undefined" @toggle="recordSource">
          <summary>{{ source.heading || source.name }} · 第 {{ source.page }} 页</summary>
          <p class="lab-quote">{{ source.quote }}</p>
          <button class="button secondary" type="button" :disabled="!!busy" @click="sourceClick(source)">定位原文</button>
        </details>
        <template v-if="attempt.actual">
          <form v-if="pendingQuestion && last?.name === 'askLearner'" class="lab-predict" @submit.prevent="answer(response)">
            <label for="lab-response">{{ last.input.question }}</label>
            <textarea class="form-input" id="lab-response" v-model="response" maxlength="600" rows="3" required />
            <button class="button dark" type="submit" :disabled="!!busy || !response.trim()">保存解释</button>
          </form>
          <button v-if="pendingReview" class="button secondary" type="button" :disabled="!!busy" @click="markReviewed">我已核对这段原文</button>
          <div v-if="canGuide && ai.configured" class="lab-predict">
            <label class="lab-consent"><input v-model="consent" type="checkbox" :disabled="!!busy"> 同意发送本次预测、解释、已确认的手写步骤及相关原文给模型</label>
            <button class="button dark" type="button" :disabled="!!busy || !consent" @click="guide">请 Agent 选择下一步</button>
          </div>
          <p v-if="!ai.configured">已保存本地执行结果。连接模型后可继续辅导。</p>
          <div v-if="last?.name === 'finishLab' || last?.name === 'offerRetest'" class="lab-result" role="status">
            <h3>{{ actions[last.name] }}</h3><p>{{ last.input.reason }}</p>
          </div>
          <button v-if="currentRun === 1" class="button secondary" type="button" :disabled="!!busy || pendingQuestion || pendingReview" @click="retest">开始变式复测</button>
        </template>
      </aside>

      <section v-if="attempt.actual" class="lab-card lab-evidence">
        <div class="lab-card-head">
          <h2>手写过程核对</h2>
          <button class="button secondary" type="button" :aria-expanded="showHandwriting" @click="showHandwriting = !showHandwriting">{{ showHandwriting ? '收起' : attempt.handwriting ? '查看核对' : '上传手写步骤' }}</button>
        </div>
        <LazyLabHandwriting v-if="showHandwriting" :key="`${current.id}:${currentRun}`" :config="attempt.config"
          :saved="attempt.handwriting" :configured="ai.configured && Boolean(ai.visionModel)" :disabled="!!busy" @save="saveHandwriting" @replay="replay" />
      </section>

      <section class="lab-card lab-evidence" aria-labelledby="lab-evidence-title">
        <h2 id="lab-evidence-title">学习证据</h2>
        <p class="lab-config">资料提取 · {{ current.setup.model }}</p>
        <p v-if="current.attempts[0]?.actual">{{ current.setup.reason }}</p>
        <details v-for="(run, index) in current.attempts" :key="index" :open="index === currentRun - 1">
          <summary>{{ index ? '变式复测' : '首次验证' }} · {{ run.actual ? (matches(run) ? '预测一致' : '预测有差异') : '待预测' }}</summary>
          <p>{{ description(run.config) }}</p>
          <dl v-if="run.prediction && run.actual"><dt>预测</dt><dd>{{ outcome(run.prediction) }}</dd><dt>执行</dt><dd>{{ outcome(run.actual) }}</dd></dl>
          <p v-if="run.explanation">解释：{{ run.explanation }}</p>
          <p v-if="run.consultedSource">预测前查看过实验页原文。</p>
          <ul v-if="savedHandwriting[index]?.length" class="lab-trace">
            <li v-for="step in savedHandwriting[index]?.filter(item => item.row)" :key="step.key">
              <strong>{{ step.label }} · {{ step.status === 'difference' ? '有差异' : '一致' }}</strong>
              <p>{{ step.row?.transcription }}</p>
            </li>
          </ul>
          <ol v-if="run.trace.length" class="lab-trace">
            <li v-for="trace in run.trace" :key="trace.id">
              <strong>{{ actions[trace.name] }}</strong>
              <small>{{ trace.model }} · {{ trace.elapsedMs }} ms</small>
              <p>{{ trace.input.reason }}</p>
              <p v-if="trace.name === 'searchLabSource'">{{ trace.input.query }} · {{ trace.outcome === 'failed' ? '检索未完成' : `返回 ${trace.matches ?? 0} 个片段` }}</p>
              <p v-if="trace.retrievalNotes?.length">{{ trace.retrievalNotes.join('。') }}</p>
              <p v-if="trace.name === 'askLearner'">{{ trace.input.question }}</p>
            </li>
          </ol>
          <dl v-for="entry in run.answers" :key="entry.question"><dt>{{ entry.question }}</dt><dd>{{ entry.response }}</dd></dl>
          <p v-if="run.reviewed.length">已确认核对 {{ run.reviewed.length }} 段原文。</p>
        </details>
      </section>
    </div>
  </div>
</template>

<style src="../assets/practice-lab.css"></style>
