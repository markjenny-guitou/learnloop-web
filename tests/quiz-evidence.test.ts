import { describe, it, expect } from 'vitest'
import { buildQuizEvidence, resolveQuizEvidence, resolveReviewEvidence } from '../shared/quiz-evidence'
import { validateQuiz } from '../shared/quiz'
import type { QuizSource, QuizSettings, Question } from '../shared/quiz'

const source: QuizSource = { id: 'long-source-uuid-a', documentId: 'doc-a', name: '状态对照.md', page: 1, text: '| 加入记录 | 处理甲 | 处理乙 |\n| --- | --- | --- |\n| A、B、C 依次加入后的移除顺序 | C、B、A | A、B、C |' }
const settings: QuizSettings = { count: 1, kind: 'single', difficulty: '基础理解', target: '' }
const modelQuestion = { kind: 'single', stem: '记录乙对应的排列是哪一个', options: ['A、B、C', 'C、B、A', 'B、A、C', 'C、A、B'], answer: 'A', explanation: '根据记录乙所在列核对排列。', evidenceIds: ['S1-E1'] }
const modelOutput = { status: 'ready', note: '', questions: [modelQuestion] }

describe('原文依据目录', () => {
  it('完整保留表格列，修复模型跳列拼接引文的失败场景', () => {
    const catalog = buildQuizEvidence([source])
    const output = resolveQuizEvidence(modelOutput, settings, [source], catalog)
    expect(output.questions[0]!.evidence[0]).toEqual({ chunkId: source.id, quote: source.text })
    const fabricated = { ...output, questions: [{ ...output.questions[0]!, evidence: [{ chunkId: source.id, quote: 'A、B、C 依次加入后的移除顺序 | A、B、C' }] }] }
    expect(() => validateQuiz(fabricated, settings, [source])).toThrow('第 1 题的第 1 处原文依据')
  })

  it('长段落、公式、Markdown 和 Unicode 均保留原文字形及长度边界', () => {
    const long = { ...source, text: '# 标题\r\n\r\n' + '状态 🟢 与 m−1 必须保持原样。'.repeat(100) }
    const catalog = buildQuizEvidence([long])
    expect(catalog.length).toBeGreaterThan(1)
    for (const entry of catalog) {
      expect(long.text.includes(entry.quote)).toBe(true)
      expect(entry.quote.length).toBeGreaterThanOrEqual(8)
      expect(entry.quote.length).toBeLessThanOrEqual(400)
      expect(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(entry.quote)).toBe(false)
    }
  })

  it('未知编号或篡改目录中的引文仍然拒收', () => {
    const catalog = buildQuizEvidence([source])
    expect(() => resolveQuizEvidence({ ...modelOutput, questions: [{ ...modelQuestion, evidenceIds: ['S999-E1'] }] }, settings, [source], catalog)).toThrow('第 1 题选择了不存在')
    expect(() => resolveQuizEvidence(modelOutput, settings, [source], [{ ...catalog[0]!, quote: '这段文字不在任何原文之中' }])).toThrow('原文依据')
  })

  it('依据编号映射后仍检查题量、题型和重复内容', () => {
    const catalog = buildQuizEvidence([source])
    expect(() => resolveQuizEvidence(modelOutput, { ...settings, count: 2 }, [source], catalog)).toThrow('数量')
    expect(() => resolveQuizEvidence({ ...modelOutput, questions: [modelQuestion, modelQuestion] }, { ...settings, count: 2 }, [source], catalog)).toThrow('重复题目')
    expect(() => resolveQuizEvidence(modelOutput, { ...settings, kind: 'short' }, [source], catalog)).toThrow('题型')
  })

  it('保留资料不足状态，不通过补造依据发布题目', () => {
    expect(resolveQuizEvidence({ status: 'insufficient', note: '尚无正文', questions: [] }, settings, [source], [])).toEqual({ status: 'insufficient', note: '尚无正文', questions: [] })
    expect(() => resolveQuizEvidence({ ...modelOutput, status: 'insufficient' }, settings, [source], buildQuizEvidence([source]))).toThrow('不一致')
  })

  it('简答点评按本题来源回填原文，拒绝其他片段和无效题目', () => {
    const other = { ...source, id: 'long-source-uuid-b', documentId: 'doc-b', text: '另一份记录只有 LOCAL_WAIT 标记，不应被用作本题来源。' }
    const sources = [source, other]
    const catalog = buildQuizEvidence(sources)
    const question: Question = { ...modelQuestion, id: 'question-real-id', kind: 'short', options: [], evidence: [{ chunkId: source.id, quote: source.text }] }
    const review = { questionId: question.id, verdict: 'correct', feedback: '已对照本题所属原文核对记录。', evidenceIds: ['S1-E1'] }
    expect(resolveReviewEvidence({ reviews: [review] }, [question], sources, catalog).reviews[0]!.evidence).toEqual(question.evidence)
    expect(() => resolveReviewEvidence({ reviews: [{ ...review, evidenceIds: ['S2-E1'] }] }, [question], sources, catalog)).toThrow('范围外')
    expect(() => resolveReviewEvidence({ reviews: [{ ...review, questionId: 'missing' }] }, [question], sources, catalog)).toThrow('题目编号不存在')
    expect(() => resolveReviewEvidence({ reviews: [review, review] }, [question], sources, catalog)).toThrow('数量')
  })

  it('相同引文在不同文档中仍保留独立的来源归属', () => {
    const other = { ...source, id: 'source-b', documentId: 'doc-b' }
    const catalog = buildQuizEvidence([source, other])
    const output = resolveQuizEvidence({ ...modelOutput, questions: [{ ...modelQuestion, evidenceIds: ['S2-E1'] }] }, settings, [source, other], catalog)
    expect(output.questions[0]!.evidence[0]!.chunkId).toBe(other.id)
  })
})
