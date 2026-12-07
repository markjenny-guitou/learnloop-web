import { handwritingSchema, type LearningObservation } from './lab-observation'
import { executeLab, type LabAttempt, type LabConfig, type LabSession } from './practice-lab'
import type { QuizSession } from './quiz'
import type { Chunk, Material } from './types'

export interface LabMaterialVersion {
  previousId: string
  replacementId: string
  courseId: string
}

export function labCheckpoints(config: LabConfig) {
  const actual = executeLab(config)
  if (config.kind === 'queue') {
    return [
      { key: 'length', label: '操作前的有效长度', value: (config.rear - config.front + config.size) % config.size },
      { key: 'allowed', label: '是否允许操作', value: Number(actual.status === 'changed') },
      { key: 'front', label: '操作后的 front', value: actual.first },
      { key: 'rear', label: '操作后的 rear', value: actual.second }
    ] as const
  }
  const mid = Math.floor((config.left + config.right) / 2)
  const comparison = Math.sign(config.target - config.values[mid]!)
  return [
    { key: 'mid', label: '本轮 mid', value: mid },
    { key: 'comparison', label: '目标值与中点值比较', value: comparison },
    { key: 'left', label: '执行后的 left', value: actual.first },
    { key: 'right', label: '执行后的 right', value: actual.second }
  ] as const
}

export function compareHandwriting(config: LabConfig, raw: unknown) {
  const rows = handwritingSchema.parse(raw)
  const checkpoints = labCheckpoints(config)
  for (const row of rows) {
    const point = checkpoints.find(item => item.key === row.key)
    if (!point || (row.key === 'allowed' && ![0, 1].includes(row.value)) ||
      (row.key === 'comparison' && ![-1, 0, 1].includes(row.value))) throw new Error('手写步骤超出当前实验范围。')
  }
  return checkpoints.map(point => {
    const row = rows.find(item => item.key === point.key)
    return { ...point, row, status: !row ? 'missing' as const : row.value === point.value ? 'match' as const : 'difference' as const }
  })
}

export interface EvidenceNode {
  observation: LearningObservation
  recordId: string
  title: string
  date: string
  valid: boolean
  sources: { id: string; label: string }[]
}

function attemptMatches(item: LabAttempt) {
  return item.prediction?.status === item.actual?.status && item.prediction?.first === item.actual?.first && item.prediction?.second === item.actual?.second
}

export function buildLearningEvidence(
  sessions: LabSession[], quizzes: QuizSession[], materials: Material[], chunks: Chunk[], versions: LabMaterialVersion[]
) {
  const docs = new Map(materials.map(doc => [doc.id, doc]))
  const byId = new Map(chunks.map(chunk => [chunk.id, chunk]))
  const superseded = new Set(versions.map(version => version.previousId))
  const nodes: EvidenceNode[] = []
  const topics = new Map<string, Set<LabConfig['kind']>>()
  const label = (chunk: Chunk | undefined, fallback: string) => chunk?.heading || fallback
  for (const session of sessions) {
    const kind = session.attempts[0]?.config.kind
    if (!kind) continue
    for (const source of session.sources) {
      const chunk = byId.get(source.id)
      if (chunk?.documentId !== session.materialId || !chunk.text.includes(source.quote)) continue
      const linked = topics.get(source.id) ?? new Set()
      linked.add(kind)
      topics.set(source.id, linked)
    }
    session.attempts.forEach((attempt, index) => {
      if (!attempt.actual || !attempt.prediction) return
      const relatedSources = [...new Map([...session.sources, ...(attempt.search?.sources ?? [])].map(source => [source.id, source])).values()]
      const valid = docs.has(session.materialId) && !superseded.has(session.materialId) && relatedSources.length > 0 &&
        relatedSources.every(source => {
          const current = byId.get(source.id)
          return current?.documentId === session.materialId && current.text.includes(source.quote)
        })
      nodes.push({
        recordId: session.id, title: session.title, date: attempt.submittedAt ?? session.updatedAt, valid,
        sources: relatedSources.map(source => ({ id: source.id, label: label(byId.get(source.id), source.heading || source.name) })),
        observation: {
          id: `experiment:${session.id}:${index}`, kind, activity: index ? 'retest' : 'experiment',
          result: attemptMatches(attempt) ? 'match' : 'difference',
          assistance: attempt.consultedSource ? 'source' : attempt.consultedSource === false ? 'none-on-page' : 'unrecorded',
          handwrittenDifference: Boolean(attempt.handwriting && compareHandwriting(attempt.config, attempt.handwriting).some(row => row.status === 'difference'))
        }
      })
    })
  }
  for (const quiz of quizzes) {
    if (quiz.status !== 'submitted') continue
    for (const question of quiz.questions) {
      const review = quiz.reviews[question.id]
      if (!review || review.verdict === 'ungraded' || !quiz.answers[question.id]?.trim() || quiz.disputed.includes(question.id)) continue
      const ids = [...new Set(question.evidence.map(source => source.chunkId))]
      const linked = new Set(ids.flatMap(id => [...(topics.get(id) ?? [])]))
      if (linked.size !== 1) continue
      const valid = ids.length > 0 && ids.every(id => {
        const chunk = byId.get(id)
        return chunk && docs.has(chunk.documentId) && !superseded.has(chunk.documentId) &&
          question.evidence.filter(item => item.chunkId === id).every(item => chunk.text.replace(/\s+/g, '').includes(item.quote.replace(/\s+/g, '')))
      })
      nodes.push({
        recordId: quiz.id, title: question.stem.slice(0, 100), date: quiz.createdAt, valid,
        sources: ids.map(id => ({ id, label: label(byId.get(id), quiz.sources.find(source => source.id === id)?.name || '原文') })),
        observation: {
          id: `quiz:${quiz.id}:${question.id}`, kind: [...linked][0]!, activity: 'quiz', assistance: 'unrecorded',
          result: review.verdict === 'correct' ? 'match' : review.verdict === 'partial' ? 'partial' : 'difference', handwrittenDifference: false
        }
      })
    }
  }
  return nodes.sort((a, b) => b.date.localeCompare(a.date))
}
