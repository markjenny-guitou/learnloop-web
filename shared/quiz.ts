import { z } from 'zod'
import type { Chunk } from './types'
import { retrieve } from './learning'
import type { DiagnosisReport, FollowUp } from './investigation'

export const quizSourceSchema = z.object({ id: z.string().max(100), documentId: z.string().max(100), name: z.string().max(200), page: z.number().int().positive(), text: z.string().min(8).max(3000) })
export const evidenceSchema = z.object({ chunkId: z.string().max(100), quote: z.string().min(8).max(400) })
export const questionSchema = z.object({
  kind: z.enum(['single', 'short']), stem: z.string().min(5).max(1200),
  options: z.array(z.string().min(1).max(500)).max(4), answer: z.string().min(1).max(1500),
  explanation: z.string().min(5).max(1800), evidence: z.array(evidenceSchema).min(1).max(3)
})
export const quizOutputSchema = z.object({ status: z.enum(['ready', 'insufficient']), note: z.string().max(500), questions: z.array(questionSchema).max(5) })
export const reviewSchema = z.object({ questionId: z.string().max(100), verdict: z.enum(['correct','partial','incorrect']), feedback: z.string().min(5).max(1500), evidence: z.array(evidenceSchema).min(1).max(3) })
export const reviewsOutputSchema = z.object({ reviews: z.array(reviewSchema).min(1).max(5) })
export const quizSettingsSchema = z.object({ count: z.number().int().min(1).max(5), kind: z.enum(['single','short','mixed']), difficulty: z.enum(['基础理解','联系分析']), target: z.string().max(300) })
export type QuizSource = z.infer<typeof quizSourceSchema>
export type QuizSettings = z.infer<typeof quizSettingsSchema>
export type Question = z.infer<typeof questionSchema> & { id: string }
export type Review = { verdict: 'correct' | 'partial' | 'incorrect' | 'ungraded'; feedback: string; method: 'local' | 'model'; evidence: z.infer<typeof evidenceSchema>[] }
export interface QuizSession { id: string; courseId: string; createdAt: string; settings: QuizSettings; sources: QuizSource[]; questions: Question[]; answers: Record<string,string>; reviews: Record<string,Review>; disputed: string[]; linkedDocuments: string[]; status: 'answering' | 'submitted'; note: string; diagnosis?: DiagnosisReport; followUp?: FollowUp }
const normalize = (text: string) => text.replace(/\s+/g,'').toLowerCase()

export function validateEvidence(evidence: z.infer<typeof evidenceSchema>[], sources: QuizSource[]) {
  return evidence.length > 0 && evidence.every(e => { const source = sources.find(s => s.id === e.chunkId); return source && source.text.replace(/\s+/g,'').includes(e.quote.replace(/\s+/g,'')) })
}
function evidenceFailure(evidence: z.infer<typeof evidenceSchema>[], sources: QuizSource[]) {
  for (let index = 0; index < evidence.length; index++) {
    const item = evidence[index]!
    const source = sources.find(candidate => candidate.id === item.chunkId)
    if (!source) return `第 ${index + 1} 处原文依据的来源片段不存在`
    if (!source.text.replace(/\s+/g, '').includes(item.quote.replace(/\s+/g, ''))) return `第 ${index + 1} 处原文依据与《${source.name}》不一致`
  }
  return '缺少可核对的原文依据'
}
export function validateQuiz(raw: unknown, settings: QuizSettings, sources: QuizSource[]) {
  const result = quizOutputSchema.parse(raw)
  if (result.status === 'insufficient') throw new Error(result.note || '所选资料不足以支持出题，请扩大资料范围或调整目标')
  if (result.questions.length !== settings.count) throw new Error(`题目数量不符合设置：需要 ${settings.count} 题，模型返回 ${result.questions.length} 题，未保存，请重试。`)
  const stems = new Set<string>()
  for (const [index, q] of result.questions.entries()) {
    if (settings.kind !== 'mixed' && q.kind !== settings.kind) throw new Error('题型与设置不符，请重新生成')
    if (!validateEvidence(q.evidence,sources)) throw new Error(`第 ${index + 1} 题的${evidenceFailure(q.evidence,sources)}，已阻止保存，请重新生成。`)
    if (stems.has(normalize(q.stem))) throw new Error('生成了重复题目，请重新生成')
    stems.add(normalize(q.stem))
    if (q.kind === 'single' && (q.options.length !== 4 || new Set(q.options.map(normalize)).size !== 4 || !/^[A-D]$/.test(q.answer))) throw new Error('选项或参考答案格式错误，请重试')
    if (q.kind === 'short' && q.options.length) throw new Error('简答题结构异常，请重新生成')
  }
  if(settings.kind === 'mixed' && settings.count > 1 && new Set(result.questions.map(q=>q.kind)).size < 2) throw new Error('混合题型未满足要求，请重试')
  return result
}
export function validateReviews(raw: unknown, questions: Question[], sources: QuizSource[]) {
  const result=reviewsOutputSchema.parse(raw)
  if(result.reviews.length!==questions.length || new Set(result.reviews.map(r=>r.questionId)).size!==questions.length) throw new Error('反馈数量或题目编号异常，请重试点评')
  for(const review of result.reviews){
    const question=questions.find(q=>q.id===review.questionId)
    if(!question || !validateEvidence(review.evidence,sources.filter(s=>question.evidence.some(e=>e.chunkId===s.id)))) throw new Error('点评来源校验失败，请重试或对照原文自查')
  }
  return result.reviews
}
export function gradeLocal(question: Question, answer: string): Review {
  if(!answer.trim()) return {verdict:'ungraded',feedback:'本题未作答，不用于薄弱项判断。',method:'local',evidence:[]}
  if(question.kind === 'short') return {verdict:'ungraded',feedback:'等待模型辅助点评；可对照参考答案自查。',method:'local',evidence:[]}
  const correct=answer===question.answer
  return {verdict:correct?'correct':'incorrect',feedback:correct?'与本题生成的参考选项一致。':'与本题生成的参考选项不同，请核对解析与原文。',method:'local',evidence:question.evidence}
}
export function selectQuizSources(chunks: Chunk[], documentIds: string[], target: string, names: Record<string,string>, vector?: number[], model?: string, preferredIds: string[] = [], rankedOverride?: Chunk[]): QuizSource[] {
  const scoped=chunks.filter(c=>documentIds.includes(c.documentId) && c.text.trim().length>=8)
  const ranked=target.trim()?(rankedOverride ?? retrieve(scoped,target,vector,model,30)):scoped
  if(target.trim() && !ranked.length && !preferredIds.length) return []
  const selected: Chunk[]=[]
  const add=(c?:Chunk)=>{if(c && selected.length<10 && !selected.some(s=>s.id===c.id) && selected.reduce((n,s)=>n+s.text.length,0)+c.text.length<=14000)selected.push(c)}
  preferredIds.forEach(id=>add(scoped.find(c=>c.id===id)))
  for(const id of documentIds) add(ranked.find(c=>c.documentId===id))
  if(target.trim())ranked.forEach(add)
  else for(let i=1;i<10;i++)for(const id of documentIds){const list=scoped.filter(c=>c.documentId===id);add(list[Math.floor(i*list.length/10)])}
  return selected.map(c=>({id:c.id,documentId:c.documentId,name:names[c.documentId]??'用户资料',page:c.page,text:c.text}))
}
export function weakDocuments(session: QuizSession): string[] {
  return [...new Set(session.questions.filter(q=>session.answers[q.id]?.trim() && !session.disputed.includes(q.id) && ['incorrect','partial'].includes(session.reviews[q.id]?.verdict??'')).flatMap(q=>q.evidence.map(e=>session.sources.find(s=>s.id===e.chunkId)?.documentId).filter((id):id is string=>Boolean(id))))]
}
