import { z } from 'zod'

const text = (max: number) => z.string().trim().min(1).max(max)
export const researchPlanSchema = z.object({
  title: text(100),
  questions: z.array(z.object({ id: z.enum(['Q1', 'Q2', 'Q3']), question: text(200), purpose: text(250) })).min(2).max(3)
}).strict().refine(plan => new Set(plan.questions.map(q => q.id)).size === plan.questions.length, '子问题编号重复')
export const researchSearchSchema = z.object({ questionId: z.enum(['Q1', 'Q2', 'Q3']), query: text(300), reason: text(250) }).strict()
export const researchFinishSchema = z.object({
  findings: z.array(z.object({ questionId: z.enum(['Q1', 'Q2', 'Q3']), status: z.enum(['supported', 'partial', 'insufficient']), conclusion: text(1600), evidenceIds: z.array(text(30)).max(6), gap: z.string().trim().max(500) }).strict()).min(2).max(3)
}).strict()
export const researchEvidenceSchema = z.object({ id: z.string().regex(/^E\d{1,3}$/), chunkId: text(100), documentId: text(100), name: text(200), page: z.number().int().min(0), quote: text(1200) }).strict()
export const researchSearchOutputSchema = z.object({ evidence: z.array(researchEvidenceSchema).max(3), elapsedMs: z.number().int().min(0), strategy: z.enum(['hybrid', 'lexical']), reranked: z.boolean(), notes: z.array(z.string().max(300)).max(8) }).strict()
export const researchStepSchema = z.object({ id: text(200), input: researchSearchSchema, output: researchSearchOutputSchema }).strict()
export type ResearchPlan = z.infer<typeof researchPlanSchema>
export type ResearchEvidence = z.infer<typeof researchEvidenceSchema>
export type ResearchStep = z.infer<typeof researchStepSchema>
export type ResearchFinding = z.infer<typeof researchFinishSchema>['findings'][number] & { evidence: ResearchEvidence[] }
export interface ResearchReport { findings: ResearchFinding[] }
export const researchToolSchemas = { planResearch: researchPlanSchema, searchResearchMaterials: researchSearchSchema, finishResearch: researchFinishSchema }
export const RESEARCH_LIMITS = { searches: 6, perQuestion: 2, evidence: 18, rounds: 7 } as const

export function replayResearch(plan: ResearchPlan, steps: ResearchStep[], documentIds: string[]) {
  researchPlanSchema.parse(plan)
  if (steps.length > RESEARCH_LIMITS.searches) throw new Error('超出检索预算')
  const ids = new Set<string>(), queries = new Set<string>(), counts: Record<string, number> = {}, evidence = new Map<string, ResearchEvidence>(), chunks = new Map<string, string>()
  for (const raw of steps) {
    const step = researchStepSchema.parse(raw)
    if (ids.has(step.id)) throw new Error('重复的工具调用编号')
    ids.add(step.id)
    const queryKey = `${step.input.questionId}:${step.input.query.toLocaleLowerCase()}`
    if (queries.has(queryKey)) throw new Error('重复的检索查询')
    queries.add(queryKey)
    if (!plan.questions.some(q => q.id === step.input.questionId)) throw new Error('工具引用未知子问题')
    counts[step.input.questionId] = (counts[step.input.questionId] ?? 0) + 1
    if (counts[step.input.questionId]! > RESEARCH_LIMITS.perQuestion) throw new Error('单个子问题超出检索预算')
    for (const item of step.output.evidence) {
      if (!documentIds.includes(item.documentId)) throw new Error('证据越出已确认资料范围')
      const previous = evidence.get(item.id)
      if (previous && JSON.stringify(previous) !== JSON.stringify(item)) throw new Error('证据编号被改写')
      if (chunks.has(item.chunkId) && chunks.get(item.chunkId) !== item.id) throw new Error('同一片段的证据编号不一致')
      evidence.set(item.id, item); chunks.set(item.chunkId, item.id)
    }
  }
  if (evidence.size > RESEARCH_LIMITS.evidence) throw new Error('证据目录超出预算')
  return { counts, evidence: [...evidence.values()] }
}

export function validateResearchSearch(plan: ResearchPlan, steps: ResearchStep[], documentIds: string[], input: unknown) {
  const args = researchSearchSchema.parse(input), state = replayResearch(plan, steps, documentIds)
  if (!plan.questions.some(q => q.id === args.questionId)) throw new Error('工具引用未知子问题')
  if (steps.length >= RESEARCH_LIMITS.searches || (state.counts[args.questionId] ?? 0) >= RESEARCH_LIMITS.perQuestion) throw new Error('检索预算已用完')
  if (steps.some(s => s.input.questionId === args.questionId && s.input.query.toLocaleLowerCase() === args.query.toLocaleLowerCase())) throw new Error('补充检索需要更换关键词，不能重复同一查询')
  return args
}

export function resolveResearchReport(plan: ResearchPlan, steps: ResearchStep[], documentIds: string[], input: unknown): ResearchReport {
  const result = researchFinishSchema.parse(input), state = replayResearch(plan, steps, documentIds)
  if (plan.questions.some(q => !state.counts[q.id])) throw new Error('每个子问题至少需要一次真实检索')
  if (result.findings.length !== plan.questions.length || new Set(result.findings.map(f => f.questionId)).size !== plan.questions.length) throw new Error('研读结果必须逐项覆盖已确认子问题')
  return { findings: plan.questions.map(question => {
    const item = result.findings.find(f => f.questionId === question.id)
    if (!item) throw new Error('缺少已确认的子问题')
    if (new Set(item.evidenceIds).size !== item.evidenceIds.length) throw new Error('重复证据编号')
    const related = new Set(steps.filter(s => s.input.questionId === item.questionId).flatMap(s => s.output.evidence.map(e => e.id)))
    const evidence = item.evidenceIds.map(id => {
      const source = state.evidence.find(e => e.id === id)
      if (!source || !related.has(id)) throw new Error('结论引用了未知或未用于该子问题的证据')
      return source
    })
    if (item.status !== 'insufficient' && !evidence.length) throw new Error('有依据的结论必须引用原文证据')
    if (item.status !== 'supported' && !item.gap.trim()) throw new Error('资料不足时必须说明缺口')
    return { ...item, evidence }
  }) }
}

export function researchMarkdown(goal: string, plan: ResearchPlan, report: ResearchReport, steps: ResearchStep[], model: string, createdAt: string) {
  const lines = [`# ${plan.title}`, '', `研读目标：${goal}`, `模型：${model} · 时间：${createdAt}`, '', '> 基于所选资料片段的模型辅助研读。证据编号与原文经过校验，语义支持关系仍需人工核查；不是全文总结或掌握率评估。', '']
  for (const finding of report.findings) {
    lines.push(`## ${plan.questions.find(q => q.id === finding.questionId)?.question}`, `状态：${{ supported: '已有依据', partial: '依据不完整', insufficient: '资料不足' }[finding.status]}`, '', finding.conclusion, '')
    if (finding.gap) lines.push(`待补充：${finding.gap}`, '')
    for (const source of finding.evidence) lines.push(`### [${source.id}] ${source.name} · ${source.page} 页/段`, ...source.quote.split('\n').map(line => `> ${line}`), '')
  }
  lines.push('## 实际检索记录', '')
  steps.forEach((s, i) => lines.push(`${i + 1}. ${s.input.questionId} · ${s.input.query} · ${s.output.strategy}${s.output.reranked ? ' + 重排序' : ''} · ${s.output.elapsedMs}ms · ${s.output.evidence.length}条证据`, `   行动说明：${s.input.reason}`, ...s.output.notes.map(note => `   ${note}`)))
  return lines.join('\n')
}
