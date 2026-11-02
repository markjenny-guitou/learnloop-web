import { z } from 'zod'
import {
  questionSchema, reviewSchema, validateQuiz, validateReviews,
  type QuizSource, type QuizSettings, type Question
} from './quiz'

// The model selects references; original quotations are resolved by the application.
const evidenceIdsSchema = z.array(z.string().min(1).max(40)).min(1).max(3)
const modelQuestionSchema = questionSchema.omit({ evidence: true }).extend({ evidenceIds: evidenceIdsSchema })
const modelReviewSchema = reviewSchema.omit({ evidence: true }).extend({ evidenceIds: evidenceIdsSchema })
export const modelQuizOutputSchema = z.object({ status: z.enum(['ready', 'insufficient']), note: z.string().max(500), questions: z.array(modelQuestionSchema).max(5) })
export const modelReviewsOutputSchema = z.object({ reviews: z.array(modelReviewSchema).min(1).max(5) })

export function quizModelSchema(settings: QuizSettings) {
  const question = settings.kind === 'mixed' ? modelQuestionSchema : modelQuestionSchema.extend({ kind: z.literal(settings.kind) })
  return modelQuizOutputSchema.extend({ questions: z.array(question).max(settings.count).describe(`status=ready时必须恰好${settings.count}道题；status=insufficient时必须为空数组。`) })
}

export interface QuizEvidenceEntry { id: string; chunkId: string; quote: string }
export class QuizEvidenceError extends Error {}

function quoteWindows(text: string): string[] {
  const quotes: string[] = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(start + 360, text.length)
    // Keep a Unicode surrogate pair in the same window.
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
    const quote = text.slice(start, end).trim()
    if (quote.length >= 8) quotes.push(quote)
    if (end === text.length) break
    start = end - 60
    if (/[\uDC00-\uDFFF]/.test(text[start]!)) start++
  }
  return quotes
}

export function buildQuizEvidence(sources: QuizSource[]): QuizEvidenceEntry[] {
  return sources.flatMap((source, sourceIndex) => {
    const paragraphs = source.text.split(/\r?\n[ \t]*\r?\n/).map(text => text.trim()).filter(text => text.length >= 8)
    const quotes = [...new Set((paragraphs.length ? paragraphs : [source.text]).flatMap(quoteWindows))]
    return quotes.map((quote, index) => ({ id: `S${sourceIndex + 1}-E${index + 1}`, chunkId: source.id, quote }))
  })
}

function resolveEvidence(ids: string[], catalog: QuizEvidenceEntry[], label: string, allowed?: Set<string>) {
  return [...new Set(ids)].map(id => {
    const entry = catalog.find(candidate => candidate.id === id)
    if (!entry) throw new QuizEvidenceError(`${label}选择了不存在的原文依据编号，已阻止保存，请重试。`)
    if (allowed && !allowed.has(entry.chunkId)) throw new QuizEvidenceError(`${label}引用了本题范围外的原文依据，已阻止保存。`)
    return { chunkId: entry.chunkId, quote: entry.quote }
  })
}

export function resolveQuizEvidence(raw: unknown, settings: QuizSettings, sources: QuizSource[], catalog: QuizEvidenceEntry[]) {
  const result = modelQuizOutputSchema.parse(raw)
  if (result.status === 'insufficient') {
    if (result.questions.length) throw new QuizEvidenceError('模型的资料不足状态与题目内容不一致，已阻止保存，请重试。')
    return { status: result.status, note: result.note, questions: [] }
  }
  const output = { ...result, questions: result.questions.map(({ evidenceIds, ...question }, index) => ({ ...question, evidence: resolveEvidence(evidenceIds, catalog, `第 ${index + 1} 题`) })) }
  try { return validateQuiz(output, settings, sources) }
  catch (error) { throw new QuizEvidenceError(error instanceof Error ? error.message : '题目与原文依据校验失败，请重试。') }
}

export function resolveReviewEvidence(raw: unknown, questions: Question[], sources: QuizSource[], catalog: QuizEvidenceEntry[]) {
  const result = modelReviewsOutputSchema.parse(raw)
  const reviews = result.reviews.map(({ evidenceIds, ...review }, index) => {
    const question = questions.find(candidate => candidate.id === review.questionId)
    if (!question) throw new QuizEvidenceError(`第 ${index + 1} 条点评的题目编号不存在，已阻止保存。`)
    return { ...review, evidence: resolveEvidence(evidenceIds, catalog, `第 ${index + 1} 条点评`, new Set(question.evidence.map(item => item.chunkId))) }
  })
  try { return { reviews: validateReviews({ reviews }, questions, sources) } }
  catch (error) { throw new QuizEvidenceError(error instanceof Error ? error.message : '点评来源校验失败，请重试。') }
}
