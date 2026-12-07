import { z } from 'zod'
import type { Chunk } from '../../shared/types'
import type { LearningStore } from './useLearning'
import { db } from '../lib/database'
import { searchMaterials } from '../lib/retrieval'
import { requestQuiz } from '../lib/quiz-stream'
import { uid } from '../../shared/learning'
import { compareHandwriting } from '../../shared/lab-evidence'
import type { HandwrittenStep } from '../../shared/lab-observation'
import {
  LAB_LIMITS, LAB_TARGETS, executeLab, labDecisionSchema, labPredictionSchema,
  labSource, makeLabVariant, validateLabDecision,
  type LabAttempt, type LabKind, type LabPrediction, type LabRequest, type LabSession, type LabSource, type LabTrace
} from '../../shared/practice-lab'

const resultSchema = z.object({ decision: labDecisionSchema, model: z.string().min(1).max(200) })
const emptyAttempt = (config: LabAttempt['config']): LabAttempt => ({ config, answers: [], trace: [], reviewed: [] })

export function usePracticeLab(store: LearningStore) {
  const courseId = store.courseId.value
  const selected = ref('')
  const kind = ref<LabKind>('queue')
  const consent = ref(false)
  const current = shallowRef<LabSession>()
  const proposal = shallowRef<LabSession>()
  const history = shallowRef<LabSession[]>([])
  const busy = ref('')
  const progress = ref(0)
  const error = ref('')
  const attempt = computed(() => current.value?.attempts.at(-1))
  const last = computed(() => attempt.value?.trace.at(-1))
  const pendingQuestion = computed(() => {
    const decision = last.value
    return decision?.name === 'askLearner' && !attempt.value?.answers.some(answer => answer.question === decision.input.question)
  })
  const pendingReview = computed(() => {
    const decision = last.value
    return decision?.name === 'reviewLabSource' && !attempt.value?.reviewed.includes(decision.input.evidenceId)
  })
  const canGuide = computed(() => Boolean(attempt.value?.actual && attempt.value.trace.length < LAB_LIMITS.decisions &&
    last.value?.name !== 'finishLab' && last.value?.name !== 'offerRetest' && !pendingQuestion.value && !pendingReview.value))
  let operation: AbortController | undefined
  let disposed = false

  function check(signal?: AbortSignal) {
    if (disposed || signal?.aborted || store.courseId.value !== courseId) throw new DOMException('Aborted', 'AbortError')
  }

  async function loadHistory() {
    const sessions = await db.labSessions.where('courseId').equals(courseId).toArray()
    if (!disposed && store.courseId.value === courseId) history.value = sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async function run(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (busy.value) return
    const controller = new AbortController()
    operation = controller
    busy.value = label
    progress.value = 0
    error.value = ''
    try {
      check(controller.signal)
      await action(controller.signal)
    } catch (cause) {
      if (!disposed && store.courseId.value === courseId) {
        error.value = controller.signal.aborted ? '这一轮已停止。已保存的作答可以继续。' :
          cause instanceof z.ZodError ? '模型或实验数据的格式不符合要求。' :
          cause instanceof Error ? cause.message : '处理失败，请重试。'
      }
    } finally {
      busy.value = ''
      operation = undefined
    }
  }

  async function decide(body: LabRequest, signal: AbortSignal) {
    const start = performance.now()
    const result = resultSchema.parse(await requestQuiz(body, signal, received => { progress.value = received }, '/api/ai/practice-lab'))
    check(signal)
    return { decision: validateLabDecision(result.decision, body), model: result.model, elapsedMs: Math.round(performance.now() - start) }
  }

  async function save(session: LabSession, signal: AbortSignal) {
    const saved = { ...structuredClone(session), revision: session.revision + 1, updatedAt: new Date().toISOString() }
    await db.transaction('rw', [db.labSessions, db.materials, db.chunks, db.labMaterialVersions], async () => {
      const material = await db.materials.get(session.materialId)
      const previous = await db.labSessions.get(session.id)
      const replaced = await db.labMaterialVersions.get(session.materialId)
      const sources = [...session.sources, ...session.attempts.flatMap(item => item.search?.sources ?? [])]
      const chunks = await db.chunks.bulkGet(sources.map(source => source.id))
      check(signal)
      if (material?.courseId !== courseId || chunks.some((chunk, i) => !chunk || chunk.documentId !== session.materialId ||
        chunk.courseId !== courseId || labSource(chunk, material).quote !== sources[i]!.quote)) throw new Error('来源资料已更改，请重新准备实验。')
      if (replaced) throw new Error('当前引用属于旧版资料。请用新版建立实验，旧记录可从学习证据图回看。')
      if ((previous?.revision ?? 0) !== session.revision) throw new Error('这条记录已在其他页面更新，请从实验记录重新打开。')
      await db.labSessions.put(saved)
    })
    if (disposed || store.courseId.value !== courseId) return
    current.value = saved
    await loadHistory()
  }

  function prepare() {
    if (!consent.value || !store.ai.value.configured) return
    return run('正在查找实验依据', async signal => {
      proposal.value = undefined
      const material = store.materials.value.find(item => item.id === selected.value)
      if (!material) throw new Error('请先选择一份资料。')
      if (await db.labMaterialVersions.get(material.id)) throw new Error('这份资料已有新版，请选择新版资料。')
      const target = kind.value
      const chunks = (await db.chunks.where('documentId').equals(material.id).toArray()).filter(chunk => chunk.courseId === courseId)
      check(signal)
      const found = await searchMaterials(chunks, LAB_TARGETS[target].query, store.ai.value, { limit: LAB_LIMITS.candidates, signal })
      const sources = found.results.map(({ chunk }) => labSource(chunk, material))
      if (!sources.length) throw new Error('这份资料中未找到实验相关片段。请更换资料。')
      busy.value = '正在提取实验条件'
      const { decision, model } = await decide({ mode: 'prepare', kind: target, sources }, signal)
      if (decision.name === 'reportMissingMaterial') throw new Error(decision.input.reason)
      if (decision.name !== 'proposeExperiment') throw new Error('实验准备未完成。')
      proposal.value = {
        id: uid(), courseId, materialId: material.id, title: LAB_TARGETS[target].label,
        setup: { model, callId: decision.id, reason: decision.input.reason },
        sources: decision.input.evidenceIds.map(id => sources.find(source => source.id === id)!),
        attempts: [emptyAttempt(decision.input.config)], revision: 0, updatedAt: new Date().toISOString()
      }
    })
  }

  function accept() {
    const draft = proposal.value
    if (!draft) return
    return run('正在保存实验', async signal => {
      await save(draft, signal)
      proposal.value = undefined
      consent.value = false
    })
  }

  function updateAttempt(label: string, change: (item: LabAttempt, session: LabSession, signal: AbortSignal) => void | Promise<void>) {
    const session = current.value
    if (!session) return
    return run(label, async signal => {
      const copy = structuredClone(session)
      await change(copy.attempts.at(-1)!, copy, signal)
      await save(copy, signal)
    })
  }

  function submit(prediction: LabPrediction, explanation: string, consultedSource: boolean) {
    if (attempt.value?.actual) return
    return updateAttempt('正在核对操作结果', item => {
      item.prediction = labPredictionSchema.parse(prediction)
      item.explanation = explanation.trim().slice(0, 600)
      item.consultedSource = consultedSource
      item.actual = executeLab(item.config)
      item.submittedAt = new Date().toISOString()
    })
  }

  function guide() {
    if (!canGuide.value || !consent.value || !store.ai.value.configured) return
    return updateAttempt('Agent 正在选择下一步', async (item, session, signal) => {
      const material = store.materials.value.find(value => value.id === session.materialId)
      if (!material) throw new Error('实验资料已移除。')
      if (await db.labMaterialVersions.get(material.id)) throw new Error('当前引用属于旧版资料，请使用新版重新建立实验。')
      do {
        const { decision, model, elapsedMs } = await decide({
          mode: 'guide', config: item.config, prediction: item.prediction!, explanation: item.explanation ?? '',
          sources: session.sources, answers: item.answers, reviewed: item.reviewed, search: item.search,
          decisions: item.trace.length, allowRetest: session.attempts.length === 1,
          consultedSource: Boolean(item.consultedSource), handwriting: item.handwriting
        }, signal)
        if (decision.name === 'proposeExperiment' || decision.name === 'reportMissingMaterial' || decision.name === 'recommendActivity') throw new Error('无效的辅导工具。')
        if (item.trace.some(trace => trace.id === decision.id)) throw new Error('模型返回了重复的工具编号，请重试。')
        const trace: LabTrace = { ...decision, model, elapsedMs }
        item.trace.push(trace)
        if (decision.name !== 'searchLabSource') break
        busy.value = '正在按 Agent 的查询检索原文'
        try {
          const chunks = (await db.chunks.where('documentId').equals(material.id).toArray()).filter(chunk => chunk.courseId === courseId)
          check(signal)
          const found = await searchMaterials(chunks, decision.input.query, store.ai.value, { limit: 4, signal })
          item.search = { call: decision, sources: found.results.map(({ chunk }) => labSource(chunk, material)), elapsedMs: found.elapsedMs, notes: found.notes }
          trace.matches = found.results.length
          trace.retrievalNotes = found.notes
          trace.outcome = 'completed'
          trace.elapsedMs = found.elapsedMs
        } catch (cause) {
          check(signal)
          trace.outcome = 'failed'
          trace.retrievalNotes = [cause instanceof Error ? cause.message : '检索失败']
          item.search = { call: decision, sources: [], elapsedMs: 0, notes: ['检索失败'] }
        }
        await save(session, signal)
        session.revision++
        busy.value = 'Agent 正在根据检索结果选择下一步'
      } while (item.trace.length < LAB_LIMITS.decisions)
    })
  }

  function answer(response: string) {
    const decision = last.value
    if (!pendingQuestion.value || decision?.name !== 'askLearner' || !response.trim()) return
    return updateAttempt('正在保存解释', item => {
      item.answers.push({ question: decision.input.question, response: response.trim().slice(0, 600) })
    })
  }

  function markReviewed() {
    const decision = last.value
    if (!pendingReview.value || decision?.name !== 'reviewLabSource') return
    return updateAttempt('正在保存核对记录', item => { item.reviewed.push(decision.input.evidenceId) })
  }

  function saveHandwriting(rows: HandwrittenStep[]) {
    if (!attempt.value?.actual) return
    return updateAttempt('正在保存手写核对', item => {
      if (rows.length) compareHandwriting(item.config, rows)
      item.handwriting = rows.length ? rows : undefined
      consent.value = false
    })
  }

  function retest() {
    if (current.value?.attempts.length !== 1 || !attempt.value?.actual || pendingQuestion.value || pendingReview.value) return
    return updateAttempt('正在准备变式复测', (item, session) => {
      session.attempts.push(emptyAttempt(makeLabVariant(item.config)))
      consent.value = false
    })
  }

  function open(session?: LabSession) {
    if (busy.value) return
    current.value = session
    proposal.value = undefined
    consent.value = false
    error.value = ''
  }

  function openSource(source: LabSource, show: (chunk: Chunk) => void) {
    return run('正在打开原文', async signal => {
      const chunk = await db.chunks.get(source.id)
      check(signal)
      if (!chunk || chunk.courseId !== courseId) throw new Error('原文已移除。')
      show(chunk)
    })
  }

  watch([selected, kind], () => { proposal.value = undefined; consent.value = false; error.value = '' })
  watch(() => store.materials.value.map(material => material.id).join('|'), () => {
    if (current.value && !store.materials.value.some(material => material.id === current.value?.materialId)) {
      operation?.abort()
      current.value = undefined
      consent.value = false
    }
    void loadHistory().catch(() => { error.value = '读取实验记录失败，请刷新后重试。' })
  })
  onMounted(() => { void loadHistory().catch(() => { error.value = '读取实验记录失败，请刷新后重试。' }) })
  onBeforeUnmount(() => { disposed = true; operation?.abort() })

  return {
    selected, kind, consent, current, proposal, history, busy, progress, error, attempt, last,
    pendingQuestion, pendingReview, canGuide, prepare, accept, submit, guide, answer,
    markReviewed, saveHandwriting, retest, open, openSource, stop: () => operation?.abort()
  }
}
