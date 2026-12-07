import { describe, expect, it } from 'vitest'
import { executeLab, makeLabVariant, validateLabDecision, type LabConfig, type LabRequest } from '../shared/practice-lab'

const queue: LabConfig = { kind: 'queue', size: 5, front: 3, rear: 1, operation: 'enqueue' }
const binary: LabConfig = { kind: 'binary', values: [1, 3, 5], left: 0, right: 0, target: 0 }
const source = { id: 'source', name: '实验约定.md', page: 1, quote: '已上传的实验资料。' }

describe('理解验证执行器', () => {
  it('回放环绕入队，并通过调整一个条件产生受阻变式', () => {
    expect(executeLab(queue)).toEqual({ status: 'changed', first: 3, second: 2 })
    const variant = makeLabVariant(queue)
    expect(variant).toEqual({ ...queue, rear: 2 })
    expect(executeLab(variant)).toEqual({ status: 'blocked', first: 3, second: 2 })
    expect(executeLab({ ...queue, front: 1, operation: 'dequeue' }).status).toBe('blocked')
    expect(executeLab({ ...queue, rear: 4 }).second).toBe(0)
  })

  it('保留闭区间查找的空区间边界和命中结果', () => {
    expect(executeLab(binary)).toEqual({ status: 'exhausted', first: 0, second: -1 })
    expect(executeLab(makeLabVariant(binary))).toEqual({ status: 'found', first: 0, second: 0 })
    expect(() => executeLab({ ...binary, values: [2, 1] })).toThrow()
  })
})

describe('理解验证工具限制', () => {
  it('拒绝越界配置、错误模板和未授权来源', () => {
    const body: LabRequest = { mode: 'prepare', kind: 'queue', sources: [source] }
    const proposed = (config: LabConfig, evidenceIds: string[]) => ({
      id: 'call', name: 'proposeExperiment', input: { config, evidenceIds, reason: '核对实验条件' }
    })
    expect(validateLabDecision(proposed(queue, ['source']), body).name).toBe('proposeExperiment')
    expect(() => validateLabDecision(proposed({ ...queue, rear: 5 }, ['source']), body)).toThrow()
    expect(() => validateLabDecision(proposed(binary, ['source']), body)).toThrow()
    expect(() => validateLabDecision(proposed(queue, ['another']), body)).toThrow()
  })

  it('校验引文、单次补查和复测阶段的工具预算', () => {
    const body: LabRequest = {
      mode: 'guide', config: queue, prediction: executeLab(queue), explanation: '', sources: [source],
      answers: [], reviewed: [], decisions: 1, allowRetest: true, consultedSource: false
    }
    const lookup = { id: 'call', name: 'searchLabSource', input: { query: 'front', reason: '查找边界条件' } } as const
    const review = { id: 'followup', name: 'reviewLabSource', input: { evidenceId: 'found', reason: '核对检索结果' } }
    expect(validateLabDecision(lookup, body).name).toBe('searchLabSource')
    expect(() => validateLabDecision(review, body)).toThrow()
    const searched = { ...body, search: { call: lookup, sources: [{ ...source, id: 'found' }], elapsedMs: 12, notes: [] } }
    expect(validateLabDecision(review, searched).name).toBe('reviewLabSource')
    expect(() => validateLabDecision(lookup, searched)).toThrow()
    expect(() => validateLabDecision(review, { ...searched, decisions: 2 })).toThrow()
    expect(() => validateLabDecision({ id: 'again', name: 'offerRetest', input: { reason: '再验证' } }, { ...body, allowRetest: false })).toThrow()
  })
})
