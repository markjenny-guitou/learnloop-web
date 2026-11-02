import { z } from 'zod'
import { questionSchema, quizSourceSchema, validateEvidence, type QuizSource, type Question } from './quiz'
import { buildQuizEvidence } from './quiz-evidence'

const selected = z.array(z.string().min(1).max(40)).max(3)
export const categories = ['条件遗漏', '概念混淆', '推理跳步', '表达不完整', '暂无法判断'] as const
export const claimModelSchema = z.object({ claims: z.array(z.object({ claim: z.string().min(4).max(700), status: z.enum(['supported','conflict','insufficient']), reason: z.string().min(5).max(1000), evidenceIds: selected })).min(1).max(8) })
export const diagnosisModelSchema = z.object({ items: z.array(z.object({ questionId: z.string().min(1).max(100), category: z.enum(categories), target: z.string().min(2).max(160), reason: z.string().min(5).max(1000), action: z.string().min(5).max(700), evidenceIds: selected })).min(1).max(5) })
export const visionModelSchema = z.object({ transcription: z.string().max(8000), observations: z.string().max(3000), uncertainty: z.string().max(1000) })
export const investigationInput = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('verify'), answer: z.string().min(4).max(16000), sources: z.array(quizSourceSchema).min(1).max(10) }),
  z.object({ mode: z.literal('diagnose'), reasoning: z.string().max(1500).default(''), sources: z.array(quizSourceSchema).min(1).max(10), responses: z.array(z.object({ question: questionSchema.extend({ id: z.string().min(1).max(100) }), answer: z.string().trim().min(1).max(3000), verdict: z.enum(['incorrect','partial']) })).min(1).max(5) }),
  z.object({ mode: z.literal('vision'), image: z.string().max(8000000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/) })
])
const originalEvidence = z.array(z.object({ chunkId: z.string().max(100), quote: z.string().min(8).max(400) })).max(3)
export const claimReportSchema = z.object({ claims: z.array(claimModelSchema.shape.claims.element.omit({ evidenceIds: true }).extend({ evidence: originalEvidence })).min(1).max(8) })
export const diagnosisReportSchema = z.object({ items: z.array(diagnosisModelSchema.shape.items.element.omit({ evidenceIds: true }).extend({ evidence: originalEvidence })).min(1).max(5) })
export type ClaimReport = z.infer<typeof claimReportSchema>
export type DiagnosisReport = z.infer<typeof diagnosisReportSchema> & { createdAt: string; studentExplanation?: string }
export interface FollowUp { sessionId: string; questionIds: string[]; target: string; studiedAt?: string }

function resolve(ids: string[], sources: QuizSource[], allowed?: Set<string>) {
  const catalog = buildQuizEvidence(sources)
  return [...new Set(ids)].map(id => {
    const entry = catalog.find(e => e.id === id)
    if (!entry || allowed && !allowed.has(entry.chunkId)) throw new Error('原文依据编号不存在或超出本题范围，未保存结果')
    return { chunkId: entry.chunkId, quote: entry.quote }
  })
}
export function resolveClaims(raw: unknown, answer: string, sources: QuizSource[]): ClaimReport {
  const parsed = claimModelSchema.parse(raw)
  if (new Set(parsed.claims.map(c=>c.claim)).size !== parsed.claims.length) throw new Error('核验结论重复')
  return { claims: parsed.claims.map(({ evidenceIds, ...claim }) => {
    if (!answer.includes(claim.claim)) throw new Error('核验内容不是原回答中的连续文字，未保存结果')
    const evidence = resolve(evidenceIds, sources)
    if (claim.status !== 'insufficient' && !evidence.length) throw new Error('支持或冲突判断必须引用原文')
    return { ...claim, evidence }
  }) }
}
export function resolveDiagnosis(raw: unknown, questions: Question[], sources: QuizSource[]) {
  const parsed = diagnosisModelSchema.parse(raw)
  if (parsed.items.length !== questions.length || new Set(parsed.items.map(i => i.questionId)).size !== questions.length) throw new Error('诊断题目缺失或重复，未保存结果')
  return { items: parsed.items.map(({ evidenceIds, ...item }) => {
    const question = questions.find(q => q.id === item.questionId)
    if (!question) throw new Error('诊断题目不属于本次作答')
    const evidence = resolve(evidenceIds, sources, new Set(question.evidence.map(e => e.chunkId)))
    if (item.category !== '暂无法判断' && !evidence.length) throw new Error('错误原因必须附原文依据')
    return { ...item, evidence }
  }) }
}
export function validateClaimReport(raw: unknown, answer: string, sources: QuizSource[]) {
  const report = claimReportSchema.parse(raw)
  for (const claim of report.claims) if (!answer.includes(claim.claim) || claim.status !== 'insufficient' && !claim.evidence.length || claim.evidence.length && !validateEvidence(claim.evidence, sources)) throw new Error('回答核验来源检查未通过')
  return report
}
export function validateDiagnosisReport(raw: unknown, questions: Question[], sources: QuizSource[]) {
  const report = diagnosisReportSchema.parse(raw)
  if (report.items.length !== questions.length || new Set(report.items.map(i=>i.questionId)).size !== questions.length) throw new Error('诊断题目范围不符')
  for (const item of report.items) {
    const question = questions.find(q=>q.id===item.questionId)
    if (!question || item.category !== '暂无法判断' && !item.evidence.length || item.evidence.length && !validateEvidence(item.evidence, sources.filter(s=>question.evidence.some(e=>e.chunkId===s.id)))) throw new Error('诊断依据检查未通过')
  }
  return report
}
