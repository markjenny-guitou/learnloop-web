import { describe, expect, it } from 'vitest'
import { researchPlanSchema, replayResearch, validateResearchSearch, resolveResearchReport, researchMarkdown, type ResearchPlan, type ResearchStep } from '../shared/research-agent'

const plan: ResearchPlan = { title: '协议状态研读', questions: [{ id: 'Q1', question: '初始状态是什么？', purpose: '查找初始记录' }, { id: 'Q2', question: '终止状态是什么？', purpose: '查找终止记录' }] }
const step = (id: string, q: 'Q1' | 'Q2', evidence = true): ResearchStep => ({ id, input: { questionId: q, query: `查询${id}`, reason: '查找协议原文' }, output: { evidence: evidence ? [{ id: q === 'Q1' ? 'E1' : 'E2', chunkId: `c-${q}`, documentId: 'doc', name: '软件协议', page: 1, quote: q === 'Q1' ? 'LOCAL_WAIT' : 'LOCAL_DONE' }] : [], elapsedMs: 12, strategy: 'lexical', reranked: false, notes: ['无可用向量，使用关键词检索'] } })
const steps = [step('a', 'Q1'), step('b', 'Q2')]
const finish = () => ({ findings: [{ questionId: 'Q1', status: 'supported', conclusion: '按原记录整理。', evidenceIds: ['E1'], gap: '' }, { questionId: 'Q2', status: 'partial', conclusion: '有部分状态记录。', evidenceIds: ['E2'], gap: '缺少完整终止条件' }] })
describe('专题研读工具边界', () => {
  it('拒绝重复的规划节点', () => expect(() => researchPlanSchema.parse({ ...plan, questions: [plan.questions[0], plan.questions[0]] })).toThrow())
  it('拒绝读取确认范围外的证据', () => expect(() => replayResearch(plan, steps, ['other'])).toThrow('资料范围'))
  it('拒绝重复的工具调用编号', () => expect(() => replayResearch(plan, [steps[0]!, { ...steps[1]!, id: 'a' }], ['doc'])).toThrow('重复'))
  it('重放时也拒绝重复的同题查询', () => expect(() => replayResearch(plan, [steps[0]!, { ...steps[0]!, id: 'new-id' }], ['doc'])).toThrow('重复的检索'))
  it('拒绝未知子问题', () => expect(() => validateResearchSearch(plan, [], ['doc'], { questionId: 'Q3', query: '查找状态', reason: '查找依据' })).toThrow('未知'))
  it('允许由模型改词补查，拒绝原词重复', () => {
    expect(validateResearchSearch(plan, [steps[0]!], ['doc'], { questionId: 'Q1', query: '换一个状态词', reason: '补查缺口' }).query).toBe('换一个状态词')
    expect(() => validateResearchSearch(plan, [steps[0]!], ['doc'], steps[0]!.input)).toThrow('更换关键词')
  })
  it('每个子问题最多两次检索', () => expect(() => validateResearchSearch(plan, [step('a', 'Q1'), step('b', 'Q1')], ['doc'], { questionId: 'Q1', query: '再查', reason: '额外检索' })).toThrow('预算'))
  it('防止重放时改写原证据', () => { const changed = step('c', 'Q1'); changed.output.evidence[0]!.quote = '被更改'; expect(() => replayResearch(plan, [steps[0]!, changed], ['doc'])).toThrow('改写') })
  it('不允许跳过真实检索直接生成报告', () => expect(() => resolveResearchReport(plan, [steps[0]!], ['doc'], finish())).toThrow('每个子问题'))
  it('报告必须覆盖完整计划且不能重复', () => { const output = finish(); output.findings[1]!.questionId = 'Q1'; expect(() => resolveResearchReport(plan, steps, ['doc'], output)).toThrow('逐项覆盖') })
  it('拒绝伪造证据及跨子问题证据', () => {
    const output = finish(); output.findings[0]!.evidenceIds = ['E99']; expect(() => resolveResearchReport(plan, steps, ['doc'], output)).toThrow('证据')
    output.findings[0]!.evidenceIds = ['E2']; expect(() => resolveResearchReport(plan, steps, ['doc'], output)).toThrow('该子问题')
  })
  it('已有依据状态必须有引用，部分依据必须有缺口', () => {
    const output = finish(); output.findings[0]!.evidenceIds = []; expect(() => resolveResearchReport(plan, steps, ['doc'], output)).toThrow('必须引用')
    const incomplete = finish(); incomplete.findings[1]!.gap = ''; expect(() => resolveResearchReport(plan, steps, ['doc'], incomplete)).toThrow('缺口')
  })
  it('空检索可以如实产出资料不足结果', () => {
    const output = finish(); output.findings[1] = { questionId: 'Q2', status: 'insufficient', conclusion: '现有资料无法确定。', evidenceIds: [], gap: '需要终止状态记录' }
    expect(resolveResearchReport(plan, [steps[0]!, step('b', 'Q2', false)], ['doc'], output).findings[1]!.evidence).toEqual([])
  })
  it('按原目录回填引用，并导出真实检索策略及限制', () => {
    const report = resolveResearchReport(plan, steps, ['doc'], finish())
    expect(report.findings[0]!.evidence[0]!.quote).toBe('LOCAL_WAIT')
    const md = researchMarkdown('查询状态', plan, report, steps, 'TEST_MODEL', '2026-11-03')
    expect(md).toContain('> LOCAL_WAIT'); expect(md).toContain('lexical'); expect(md).toContain('缺少完整终止条件'); expect(md).toContain('不是全文总结或掌握率评估')
  })
})
