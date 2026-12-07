import { describe, expect, it } from 'vitest'
import { buildLearningEvidence, compareHandwriting } from '../shared/lab-evidence'
import { resolveNextActivity } from '../shared/lab-observation'
import { executeLab, makeLabVariant, type LabConfig, type LabSession } from '../shared/practice-lab'
import type { QuizSession } from '../shared/quiz'
import type { Chunk, Material } from '../shared/types'

const config: LabConfig = { kind: 'queue', front: 3, rear: 1, size: 5, operation: 'enqueue' }
const stamp = '2026-12-07T00:00:00Z'
const material: Material = { id: 'doc', courseId: 'course', name: '讲义.md', type: 'MD', size: 200, createdAt: stamp, pages: 1, chunkCount: 1, indexed: false }
const chunk: Chunk = { id: 'chunk', documentId: 'doc', courseId: 'course', text: '原文用于检查操作前后的状态。', page: 1, order: 0, heading: '状态检查' }
const first = {
  config, actual: executeLab(config), prediction: { status: 'blocked', first: 3, second: 1 } as const,
  answers: [], reviewed: [], trace: [], consultedSource: true,
  handwriting: [{ key: 'allowed', value: 0, transcription: '无法执行' }] as const
}
const variant = makeLabVariant(config)
const session: LabSession = {
  id: 'lab', courseId: 'course', title: '循环队列', materialId: 'doc', updatedAt: stamp, revision: 1,
  setup: { model: 'test', callId: 'setup', reason: '原文' },
  sources: [{ id: chunk.id, name: material.name, quote: chunk.text, page: 1 }],
  attempts: [{ ...first, handwriting: [...first.handwriting] }, { config: variant, actual: executeLab(variant), prediction: executeLab(variant), answers: [], reviewed: [], trace: [] }]
}
const quiz: QuizSession = {
  id: 'quiz', courseId: 'course', createdAt: stamp, status: 'submitted', note: '', linkedDocuments: [], disputed: [],
  settings: { count: 1, difficulty: '基础理解', target: '', kind: 'short' },
  sources: [{ id: chunk.id, documentId: material.id, name: material.name, text: chunk.text, page: 1 }],
  questions: [{ id: 'q', kind: 'short', stem: '说明执行过程', options: [], answer: '依据原文', explanation: '核对实验状态', evidence: [{ chunkId: chunk.id, quote: chunk.text }] }],
  answers: { q: '原文记录' }, reviews: { q: { verdict: 'partial', method: 'model', feedback: '部分符合', evidence: [] } }
}

describe('跨次学习证据', () => {
  it('按共同原文关联练习，并保留首次与变式的差异', () => {
    const nodes = buildLearningEvidence([session], [quiz], [material], [chunk], [])
    expect(nodes.map(node => [node.observation.activity, node.observation.result, node.valid])).toEqual([
      ['experiment', 'difference', true], ['retest', 'match', true], ['quiz', 'partial', true]
    ])
    expect(nodes[0]?.observation.handwrittenDifference).toBe(true)
    expect(nodes[1]?.observation.assistance).toBe('unrecorded')
    expect(buildLearningEvidence([session], [{ ...quiz, disputed: ['q'] }], [material], [chunk], [])).toHaveLength(2)
  })

  it('将旧版本及变更的检索依据排除在候选之外', () => {
    const nodes = buildLearningEvidence([session], [quiz], [material], [chunk], [{ previousId: material.id, replacementId: 'new-doc', courseId: 'course' }])
    expect(nodes).toHaveLength(3)
    expect(nodes.every(node => !node.valid)).toBe(true)
    expect(() => resolveNextActivity({ action: 'review', observationIds: [nodes[0]!.observation.id], reason: '核对原文' }, [])).toThrow()
  })
})

describe('手写步骤核对', () => {
  it('按程序步骤顺序定位首个差异，并保留缺项', () => {
    const results = compareHandwriting(config, [
      { key: 'rear', value: 2, transcription: 'rear 改为 2' },
      { key: 'allowed', value: 0, transcription: '无法执行' }
    ])
    expect(results.map(row => [row.key, row.status])).toEqual([['length', 'missing'], ['allowed', 'difference'], ['front', 'missing'], ['rear', 'match']])
    expect(() => compareHandwriting(config, [{ key: 'mid', value: 1, transcription: '中点 1' }])).toThrow()
  })
})
