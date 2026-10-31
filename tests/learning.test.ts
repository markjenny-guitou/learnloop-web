import { describe, it, expect } from 'vitest'
import { splitText, retrieve, cosine, makeLocalPlan, validateDraft, today } from '../shared/learning'
import type { Chunk, Material } from '../shared/types'

const material: Material = { id: 'doc-a', courseId: 'space-a', name: '用户文档.txt', type: 'TXT', size: 100, createdAt: '', pages: 1, chunkCount: 1, indexed: false }
const chunk = (id: string, text: string, vector?: number[], embeddingModel?: string): Chunk => ({ id, documentId: 'doc-a', courseId: 'space-a', text, page: 1, order: 0, vector, embeddingModel })

describe('资料分块与检索', () => {
  it('长文分块不丢失结尾，并保留重叠', () => {
    const text = 'abcdefghijklmnop'.repeat(300)
    const pieces = splitText(text, 1200, 160)
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces[0]!.slice(-160)).toBe(pieces[1]!.slice(0, 160))
    expect(pieces.at(-1)!.endsWith(text.slice(-30))).toBe(true)
  })
  it('无关键词匹配时不返回任意文档', () => {
    expect(retrieve([chunk('a', '上传状态已完成')], '不存在的标记')).toEqual([])
  })
  it('支持中文双字词检索', () => {
    expect(retrieve([chunk('a', '文件已上传并保存'), chunk('b', '任务等待确认')], '上传文件').map(c => c.id)).toEqual(['a'])
  })
  it('只搜索相同模型的向量，并在混合检索时去重', () => {
    const chunks = [chunk('a', 'target', [1, 0], 'v1'), chunk('b', 'other', [1, 0], 'v2')]
    expect(retrieve(chunks, 'target', [1, 0], 'v1').map(c => c.id)).toEqual(['a'])
    expect(cosine([1], [1, 0])).toBe(0)
  })
})
describe('计划约束', () => {
  it('无资料时不能生成计划', () => { expect(makeLocalPlan([], 45, 7)).toEqual([]) })
  it('生成关联用户资料的有效草案', () => {
    const draft = makeLocalPlan([material], 45, 7)
    expect(draft).toHaveLength(7)
    expect(validateDraft(draft, [material], 45)).toBe(true)
  })
  it('阻止不存在的来源、非法日期与每日超预算', () => {
    const base = { title: '阅读用户资料', documentId: 'doc-a', date: today(), minutes: 30 }
    expect(validateDraft([{ ...base, documentId: 'missing' }], [material], 45)).toBe(false)
    expect(validateDraft([{ ...base, date: '2027-02-31' }], [material], 45)).toBe(false)
    expect(validateDraft([base, base], [material], 45)).toBe(false)
    expect(validateDraft([{ ...base, minutes: -1 }], [material], 45)).toBe(false)
  })
})
