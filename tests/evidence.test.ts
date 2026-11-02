import { describe, expect, it } from 'vitest'
import { rankChunks, retrievalMetrics } from '../shared/retrieval'
import { splitStructuredText } from '../shared/structured-text'
import { resolveClaims, resolveDiagnosis, validateClaimReport, validateDiagnosisReport } from '../shared/investigation'
import type { Chunk } from '../shared/types'
import type { Question, QuizSource } from '../shared/quiz'

const chunk=(id:string,text:string,vector?:number[],embeddingModel?:string):Chunk=>({id,documentId:'d',courseId:'c',page:1,order:0,text,vector,embeddingModel})
const sources:QuizSource[]=[{id:'a',documentId:'d',name:'protocol.md',page:1,text:'流程状态唯一标记为 LOCAL_READY。请按原始记录核对状态。'},{id:'b',documentId:'e',name:'other.md',page:2,text:'另一份记录只说明文件已保存，不包含目标状态。'}]
const question:Question={id:'q',kind:'short',stem:'写出流程状态标记',options:[],answer:'LOCAL_READY',explanation:'按原始记录核对状态',evidence:[{chunkId:'a',quote:sources[0]!.text}]}
describe('可信检索与标注评估',()=>{
  it('词法不匹配不返回任意结果，向量隔离模型和维度',()=>{
    const chunks=[chunk('a','unique_ready',[1,0],'v1'),chunk('b','other',[1,0],'v2'),chunk('c','third',[1],'v1')]
    expect(rankChunks(chunks,'missing','lexical')).toEqual([])
    expect(rankChunks(chunks,'missing','semantic',[1,0],'v1').map(r=>r.chunk.id)).toEqual(['a'])
    const fused=rankChunks(chunks,'unique_ready','hybrid',[1,0],'v1')
    expect(fused).toHaveLength(1);expect(fused[0]).toMatchObject({lexicalRank:1,semanticRank:1})
  })
  it('指标按去重后的相关集合和TopK计算，不将未标注当作满分',()=>{
    expect(retrievalMetrics(['x','b','b','a'],['a','b'])).toEqual({hit:1,recall:1,reciprocalRank:.5})
    expect(retrievalMetrics(['x'],['a'])).toEqual({hit:0,recall:0,reciprocalRank:0})
    expect(()=>retrievalMetrics(['a'],[])).toThrow()
  })
  it('结构分块保留表格、代码及标题元数据，不伪造正文',()=>{
    const table='| 标记 | 状态 |\n| --- | --- |\n| LOCAL | READY |'
    const text=`# 协议记录\n\n${table}\n\n\`\`\`text\nalpha\n\nbeta\n\`\`\``
    const pieces=splitStructuredText(text,40)
    expect(pieces.some(p=>p.text.includes(table))).toBe(true)
    expect(pieces.some(p=>p.text.includes('alpha\n\nbeta'))).toBe(true)
    expect(pieces.every(p=>p.heading==='协议记录')).toBe(true)
    expect(pieces.every(p=>text.includes(p.text))).toBe(true)
  })
})
describe('结论与诊断边界',()=>{
  const claim={claim:'流程状态为 LOCAL_READY',status:'supported',reason:'给定记录明确列出该状态标记',evidenceIds:['S1-E1']}
  it('回填真实原文，拒绝不存在编号、非原回答片段和无证据支持判断',()=>{
    const result=resolveClaims({claims:[claim]},claim.claim,sources)
    expect(result.claims[0]!.evidence[0]!.quote).toBe(sources[0]!.text)
    expect(validateClaimReport(result,claim.claim,sources)).toEqual(result)
    expect(()=>resolveClaims({claims:[{...claim,evidenceIds:['bad']}]},claim.claim,sources)).toThrow()
    expect(()=>resolveClaims({claims:[claim]},'另一段回答',sources)).toThrow()
    expect(()=>resolveClaims({claims:[{...claim,evidenceIds:[]}]},claim.claim,sources)).toThrow()
  })
  it('依据不足可以没有引文；浏览器不接受篡改后的引文',()=>{
    expect(resolveClaims({claims:[{...claim,status:'insufficient',evidenceIds:[]}]},claim.claim,sources).claims[0]!.evidence).toEqual([])
    expect(()=>validateClaimReport({claims:[{...claim,evidence:[{chunkId:'a',quote:'完全不在原文中的伪造片段'}]}]},claim.claim,sources)).toThrow()
  })
  const item={questionId:'q',category:'条件遗漏',target:'核对完整状态标记',reason:'作答与原记录的标记存在差异',action:'回到原记录核对标记后再复测',evidenceIds:['S1-E1']}
  it('诊断只能引用本题来源，必须逐题对应；不确定结果不强加证据',()=>{
    const report=resolveDiagnosis({items:[item]},[question],sources)
    expect(validateDiagnosisReport(report,[question],sources)).toEqual(report)
    expect(()=>resolveDiagnosis({items:[{...item,evidenceIds:['S2-E1']}]},[question],sources)).toThrow()
    expect(()=>resolveDiagnosis({items:[item,item]},[question],sources)).toThrow()
    expect(resolveDiagnosis({items:[{...item,category:'暂无法判断',evidenceIds:[]}]},[question],sources).items[0]!.evidence).toEqual([])
  })
})
