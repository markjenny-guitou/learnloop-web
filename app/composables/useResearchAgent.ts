import { z } from 'zod'
import type { LearningStore } from './useLearning'
import { researchPlanSchema, validateResearchSearch, resolveResearchReport, researchMarkdown, RESEARCH_LIMITS, type ResearchPlan, type ResearchStep, type ResearchReport, type ResearchEvidence } from '../../shared/research-agent'
import { requestQuiz } from '../lib/quiz-stream'
import { searchMaterials } from '../lib/retrieval'
import { db } from '../lib/database'

interface ResearchTrace { id: number; label: string; detail: string; state: 'running' | 'done' | 'error'; elapsedMs?: number }
const actionSchema = z.object({ id: z.string().min(1).max(200), name: z.enum(['planResearch', 'searchResearchMaterials', 'finishResearch']), input: z.unknown(), model: z.string().min(1).max(200) })

export function useResearchAgent(store: LearningStore) {
  const goal = ref(''), selected = ref<string[]>([]), consent = ref(false)
  const phase = ref<'idle' | 'planning' | 'awaiting' | 'running' | 'done' | 'cancelled' | 'error'>('idle')
  const plan = ref<ResearchPlan>(), report = ref<ResearchReport>(), steps = ref<ResearchStep[]>([]), traces = ref<ResearchTrace[]>([])
  const error = ref(''), received = ref(0), model = ref(''), createdAt = ref(''), saved = ref(false), saving = ref(false)
  const busy = computed(() => phase.value === 'planning' || phase.value === 'running')
  let abort: AbortController | undefined, version = 0, disposed = false
  const documents = computed(() => store.materials.value.filter(m => selected.value.includes(m.id)).map(({ id, name }) => ({ id, name })))
  function reset() {
    ++version; abort?.abort(); phase.value = 'idle'; plan.value = undefined; report.value = undefined; steps.value = []; traces.value = []; error.value = ''; received.value = 0; saved.value = false; consent.value = false; model.value = ''; createdAt.value = ''
  }
  function stop() { abort?.abort() }
  function begin() {
    abort = new AbortController(); const token = ++version, signal = abort.signal, courseId = store.courseId.value
    return { signal, check: () => { if (disposed || token !== version || signal.aborted || courseId !== store.courseId.value) throw new DOMException('Aborted', 'AbortError') }, token }
  }
  async function action(body: unknown, operation: ReturnType<typeof begin>) {
    received.value = 0
    const trace: ResearchTrace = reactive({ id: traces.value.length + 1, label: '模型选择下一步', detail: '正在接收工具决策参数', state: 'running' })
    traces.value.push(trace); const start = performance.now()
    try {
      const result = actionSchema.parse(await requestQuiz(body, operation.signal, n => { if (operation.token === version) received.value = n }, '/api/ai/research'))
      operation.check(); trace.state = 'done'; trace.elapsedMs = Math.round(performance.now() - start)
      trace.detail = { planResearch: '模型提出子问题，等待确认', searchResearchMaterials: '模型选择检索工具', finishResearch: '模型提交结构化研读结果' }[result.name]
      return result
    } catch (err) { trace.state = 'error'; trace.elapsedMs = Math.round(performance.now() - start); throw err }
  }
  function fail(err: unknown, operation: ReturnType<typeof begin>) {
    if (operation.token !== version || disposed) return
    phase.value = operation.signal.aborted ? 'cancelled' : 'error'
    error.value = operation.signal.aborted ? '已停止。执行记录保留，未生成或保存完整研读报告。' : err instanceof z.ZodError ? '模型结果结构不符合约定，未采用本轮结果。' : err instanceof Error ? err.message : '处理失败，请重试。'
    traces.value.forEach(t => { if (t.state === 'running') t.state = 'error' })
  }
  async function prepare() {
    if (busy.value || saving.value || !consent.value || goal.value.trim().length < 3 || goal.value.length > 1000 || !documents.value.length || documents.value.length > 12 || !store.ai.value.configured) return
    const operation = begin(); phase.value = 'planning'; error.value = ''; report.value = undefined; plan.value = undefined; steps.value = []; traces.value = []; saved.value = false
    try {
      const result = await action({ mode: 'plan', goal: goal.value.trim(), documents: documents.value, steps: [] }, operation)
      operation.check()
      if (result.name !== 'planResearch') throw new Error('规划阶段不能执行其他工具')
      plan.value = researchPlanSchema.parse(result.input); model.value = result.model; phase.value = 'awaiting'
    } catch (err) { fail(err, operation) }
  }
  async function execute() {
    if (busy.value || saving.value || phase.value !== 'awaiting' || !plan.value || !consent.value) return
    const checked = researchPlanSchema.safeParse(plan.value)
    if (!checked.success) { error.value = '请填写完整且不重复的子问题，每项最多200字、目的最多250字。'; return }
    const snapshot = checked.data, scope = documents.value.map(d => ({ ...d })), documentIds = scope.map(d => d.id), target = goal.value.trim()
    const operation = begin(); phase.value = 'running'; error.value = ''; steps.value = []; report.value = undefined
    try {
      const chunks = (await store.getChunks(true)).filter(c => documentIds.includes(c.documentId) && c.text.trim()); operation.check()
      if (!chunks.length) throw new Error('所选资料没有可检索片段，请先上传可读取的资料。')
      const catalog: ResearchEvidence[] = []
      for (let round = 0; round < RESEARCH_LIMITS.rounds; round++) {
        operation.check()
        const result = await action({ mode: 'research', goal: target, documents: scope, plan: snapshot, steps: steps.value }, operation)
        if (result.model !== model.value) throw new Error('执行期间模型配置已变化，请重新规划。')
        if (steps.value.some(s => s.id === result.id)) throw new Error('工具调用编号重复，已停止本次执行。')
        if (result.name === 'finishResearch') {
          const resolved = resolveResearchReport(snapshot, steps.value, documentIds, result.input)
          operation.check(); report.value = resolved; createdAt.value = new Date().toISOString(); phase.value = 'done'; return
        }
        if (result.name !== 'searchResearchMaterials') throw new Error('执行阶段不能修改已确认计划。')
        const input = validateResearchSearch(snapshot, steps.value, documentIds, result.input)
        const trace: ResearchTrace = reactive({ id: traces.value.length + 1, label: `${input.questionId} · 检索资料`, detail: `${input.query}｜${input.reason}`, state: 'running' })
        traces.value.push(trace)
        const search = await searchMaterials(chunks, input.query, store.ai.value, { signal: operation.signal, limit: 3, rerank: Boolean(store.ai.value.rerankModel) }); operation.check()
        const evidence = search.results.map(({ chunk }) => {
          let item = catalog.find(e => e.chunkId === chunk.id)
          if (!item) { item = { id: `E${catalog.length + 1}`, chunkId: chunk.id, documentId: chunk.documentId, name: scope.find(d => d.id === chunk.documentId)!.name, page: chunk.page, quote: chunk.text.slice(0, 1200).trim() }; catalog.push(item) }
          return item
        })
        const output: ResearchStep['output'] = { evidence, elapsedMs: search.elapsedMs, strategy: !search.indexed || search.notes.some(note => /回退关键词|没有可用的同模型向量/.test(note)) ? 'lexical' : 'hybrid', reranked: search.reranked, notes: search.notes }
        steps.value.push({ id: result.id, input, output }); trace.state = 'done'; trace.elapsedMs = search.elapsedMs
        trace.detail += `｜返回 ${evidence.length} 条证据 · ${output.strategy === 'hybrid' ? '融合检索' : '关键词检索'}${search.reranked ? ' + 重排序' : ''}${search.notes.length ? `｜${search.notes.join('；')}` : ''}`
      }
      throw new Error('已达到模型决策轮数上限，未生成完整报告。可缩小研读目标后重新规划。')
    } catch (err) { fail(err, operation) }
  }
  const markdown = computed(() => plan.value && report.value ? researchMarkdown(goal.value.trim(), plan.value, report.value, steps.value, model.value, createdAt.value) : '')
  async function save() {
    if (!markdown.value || busy.value || saving.value || saved.value) return
    saving.value = true; error.value = ''; const token = version, courseId = store.courseId.value, body = markdown.value
    try {
      const evidence = report.value!.findings.flatMap(f => f.evidence), existing = await db.chunks.bulkGet(evidence.map(e => e.chunkId))
      if (token !== version || courseId !== store.courseId.value || disposed) return
      if (existing.some((chunk, i) => !chunk || chunk.courseId !== courseId || !chunk.text.includes(evidence[i]!.quote))) throw new Error('引用资料已变化，不能保存旧报告，请重新研读。')
      await store.saveNote(plan.value!.title, body, [...new Set(evidence.map(e => e.chunkId))])
      if (token === version) saved.value = true
    } catch (err) { if (token === version) error.value = err instanceof Error ? err.message : '保存失败' } finally { saving.value = false }
  }
  function exportReport() {
    if (!markdown.value) return
    const url = URL.createObjectURL(new Blob([markdown.value], { type: 'text/markdown;charset=utf-8' })), link = document.createElement('a')
    link.href = url; link.download = 'LearnLoop-专题研读.md'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  watch([goal, selected], reset, { deep: true, flush: 'sync' })
  watch(() => store.courseId.value, () => { reset(); goal.value = ''; selected.value = [] }, { flush: 'sync' })
  watch(() => store.materials.value.map(m => `${m.id}:${m.indexed}:${m.chunkCount}`).join('|'), () => { reset(); selected.value = selected.value.filter(id => store.materials.value.some(m => m.id === id)) }, { flush: 'sync' })
  onBeforeUnmount(() => { disposed = true; ++version; abort?.abort() })
  return { goal, selected, consent, phase, plan, report, steps, traces, error, received, model, createdAt, saved, saving, busy, documents, prepare, execute, stop, save, exportReport }
}
