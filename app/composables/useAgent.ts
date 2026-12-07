import type { Chunk, Message, Trace } from '../../shared/types'
import { retrieve, uid, today, validateDraft } from '../../shared/learning'
import { toolSchemas } from '../../shared/ai-tools'
import type { LearningStore } from './useLearning'
import { db } from '../lib/database'
import { weakDocuments } from '../../shared/quiz'
import { searchMaterials } from '../lib/retrieval'

type ToolCall = { id: string; name: keyof typeof toolSchemas; input: Record<string, unknown>; output: string }
export function useAgent(store: LearningStore) {
  const messages = ref<Message[]>([])
  const running = ref(false)
  let abort: AbortController | undefined
  function stop() { abort?.abort() }
  async function search(query: string, signal?: AbortSignal) {
    const chunks = await store.getChunks()
    const report = await searchMaterials(chunks, query, store.ai.value, { signal, rerank: Boolean(store.ai.value.rerankModel) })
    let used=0
    return report.results.map(r => r.chunk).filter(c=>{if(used+c.text.length>10000)return false;used+=c.text.length;return true})
  }
  async function run(input: string) {
    if (running.value || !input.trim()) return
    if (!store.currentMaterials.value.length) { store.notify('请先添加一份现行资料，再开始学习'); return }
    abort = new AbortController()
    const signal = abort.signal
    const courseId = store.courseId.value
    running.value = true
    messages.value.push({ id: uid(), role: 'user', text: input, sources: [], traces: [], status: 'done' })
    const message: Message = reactive({ id: uid(), role: 'assistant', text: '', sources: [], traces: [], status: 'running' })
    messages.value.push(message)
    const trace = (label: string, detail = '') => { const entry: Trace = reactive({ id: uid(), label, detail, state: 'running' }); message.traces.push(entry); return entry }
    try {
      const retrieval = trace('检索你的资料', '仅检索当前学习空间')
      const sources = await search(input, signal)
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      retrieval.state = 'done'; retrieval.detail = `找到 ${sources.length} 个相关片段`
      message.sources = sources
      if (!store.ai.value.configured) {
        message.text = sources.length ? '已完成本地关键词检索，相关原文见下方来源卡片。\n\n当前尚未连接模型，因此不会生成 AI 回答。你可以点击来源阅读资料，或在设置中查看模型接入方式。' : '当前资料没有检索到相关片段。可以换一种表述，或补充资料。\n\n当前使用本地关键词检索，尚未连接 AI 模型。'
        message.status = 'done'; return
      }
      const current = store.currentMaterials.value
      const currentIds = new Set(current.map(material => material.id))
      const state = { date: today(), course: store.course.value?.name, goal: store.goal.value, dailyMinutes: store.dailyMinutes.value, planDays: store.planDays.value, materials: current.map(m => ({ id: m.id, name: m.name })), tasks: store.tasks.value.filter(task => !task.documentId || currentIds.has(task.documentId)).slice(0, 30), feedback: store.events.value.filter(event => !event.documentId || currentIds.has(event.documentId)).slice(0, 10) }
      const steps: ToolCall[][] = []
      const observedSessions = new Set<string>()
      const history = messages.value.filter(m => m.id !== message.id && m.status === 'done').slice(-12).map(m => ({ role: m.role, content: m.text.slice(0, 12000) }))
      for (let round = 0; round < 4; round++) {
        if (signal.aborted || store.courseId.value !== courseId) throw new DOMException('Aborted', 'AbortError')
        const generation = trace(round === 0 ? '连接 AI 学习助手' : '根据工具结果继续处理')
        const response = await fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ history, context: JSON.stringify({ state, sources: sources.map(c => ({ id: c.id, documentId: c.documentId, page: c.page, text: c.text })) }), steps }), signal })
        if (!response.ok || !response.body) throw new Error(response.status === 429 ? '请求较频繁，请稍后重试。' : '模型连接失败，请检查服务端配置。')
        const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ''; const calls: ToolCall[] = []; let finished = false
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const frames = buffer.split('\n\n'); buffer = frames.pop() ?? ''
            for (const frame of frames) {
              if (!frame.startsWith('data: ')) continue
              const event = JSON.parse(frame.slice(6))
              if (event.type === 'text') message.text += event.text
              if (event.type === 'error') throw new Error(event.message)
              if (event.type === 'done') finished = true
              if (event.type === 'tool') calls.push({ id: event.id, name: event.name, input: event.input, output: '' })
            }
          }
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
        if (!finished) throw new Error('连接提前结束，当前结果未完成。')
        generation.state = 'done'
        if (!calls.length) {
          const validation = trace('检查引用来源')
          const ids = [...message.text.matchAll(/\[\[([^\]]+)\]\]/g)].map(x => x[1])
          const invalid = ids.some(id => !message.sources.some(s => s.id === id))
          if (invalid || (message.sources.length && !ids.length && !store.draft.value.length)) {
            validation.state = 'error'; validation.detail = '引用未通过检查，请对照原文核实'
            message.text += '\n\n> 来源校验提示：部分结论缺少有效引用，请以原文为准。'
          } else { validation.state = 'done'; validation.detail = '已核对引用 ID；事实支持关系仍需阅读原文确认' }
          message.status = 'done'; return
        }
        if (calls.length > 5) throw new Error('工具调用超出本次任务限制。')
        for (const call of calls) {
          if (signal.aborted || courseId !== store.courseId.value) throw new DOMException('Aborted', 'AbortError')
          const toolTrace = trace(`执行工具 · ${call.name}`)
          const schema = toolSchemas[call.name]
          if (!schema) throw new Error('模型请求了不支持的工具。')
          const args = schema.parse(call.input)
          if (call.name === 'searchMaterials') {
            const found = await search((args as { query: string }).query, signal)
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
            for (const c of found) if (!message.sources.some(s => s.id === c.id)) message.sources.push(c)
            call.output = JSON.stringify(found.map(c => ({ id: c.id, documentId: c.documentId, page: c.page, text: c.text })))
            toolTrace.detail = `返回 ${found.length} 个资料片段`
          } else if (call.name === 'getLearningState') { call.output = JSON.stringify(state); toolTrace.detail = '已读取真实任务与反馈' }
          else if (call.name === 'getPracticeResults' || call.name === 'getLearningEvidence') {
            const records=(await db.quizzes.where('courseId').equals(courseId).toArray()).filter(q=>q.status==='submitted' && q.sources.every(source => currentIds.has(source.documentId))).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,3)
            records.forEach(record=>observedSessions.add(record.id))
            call.output=JSON.stringify(records.map(q=>({id:q.id,date:q.createdAt,count:q.questions.length,disputed:q.disputed.length,weakDocumentIds:weakDocuments(q),results:Object.values(q.reviews).map(r=>r.verdict),diagnosis:q.diagnosis?.items.filter(item=>!q.disputed.includes(item.questionId)).map(({questionId,category,target,action})=>({questionId,category,target,action})),followUp:q.followUp,note:'结果为学习辅助，不是正式成绩或掌握率'})))
            toolTrace.detail=`读取 ${records.length} 次真实练习记录`
          }
          else if(call.name==='proposeTargetedPractice'){
            const proposed=args as {sessionId:string;questionIds:string[];reason:string}
            const session=await db.quizzes.get(proposed.sessionId)
            const items=session?.diagnosis?.items.filter(item=>proposed.questionIds.includes(item.questionId) && item.category!=='暂无法判断' && !session.disputed.includes(item.questionId))??[]
            if(courseId!==store.courseId.value)throw new DOMException('Aborted','AbortError')
            if(!session || !observedSessions.has(session.id) || session.courseId!==courseId || new Set(proposed.questionIds).size!==proposed.questionIds.length || items.length!==proposed.questionIds.length){call.output=JSON.stringify({error:'必须先读取有效、无异议的已保存诊断，才能提出复测草案'});toolTrace.state='error'}
            else{store.practiceProposal.value={sessionId:session.id,questionIds:items.map(item=>item.questionId),target:items.map(item=>item.target).join('；').slice(0,300)};call.output=JSON.stringify({status:'practice_draft_waiting_for_user',reason:proposed.reason,...store.practiceProposal.value});toolTrace.detail='已准备复测目标，等待用户在智慧出题中确认'}
          }
          else {
            const proposed = args as { reason: string; tasks: Array<{ title: string; documentId: string; date: string; minutes: number }> }
            if (!validateDraft(proposed.tasks, store.currentMaterials.value, store.dailyMinutes.value)) { call.output = JSON.stringify({ error: '计划不符合资料、日期或每日时间预算，请修正。' }); toolTrace.state = 'error' }
            else { store.draft.value = proposed.tasks; store.draftReason.value = proposed.reason; call.output = JSON.stringify({ status: 'draft_waiting_for_user', count: proposed.tasks.length }); toolTrace.detail = '草案已生成，等待你确认保存' }
          }
          if (toolTrace.state !== 'error') toolTrace.state = 'done'
        }
        steps.push(calls)
        message.text += message.text ? '\n\n' : ''
      }
      throw new Error('已达到本次任务的步骤上限，请缩小请求范围。')
    } catch (err) {
      const cancelled = signal.aborted || (err instanceof Error && err.name === 'AbortError')
      message.status = cancelled ? 'cancelled' : 'error'
      message.text += `\n\n${cancelled ? '已停止生成，以上内容可能尚未完成。' : err instanceof Error ? err.message : '处理失败，请重试。'}`
      for (const item of message.traces) if (item.state === 'running') item.state = 'error'
    } finally { running.value = false }
  }
  function clear() { if (!running.value) messages.value = [] }
  function reset() { stop(); messages.value = [] }
  onBeforeUnmount(stop)
  return { messages, running, run, stop, clear, reset }
}
