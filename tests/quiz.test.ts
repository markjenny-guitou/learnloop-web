import { describe,it,expect } from 'vitest'
import { validateQuiz,validateReviews,gradeLocal,selectQuizSources,weakDocuments } from '../shared/quiz'
import type { QuizSettings,QuizSource,Question,QuizSession } from '../shared/quiz'
import type { Chunk } from '../shared/types'
const settings:QuizSettings={count:1,kind:'single',difficulty:'基础理解',target:''}
const source:QuizSource={id:'chunk-a',documentId:'doc-a',name:'流程文档',page:1,text:'流程记录的唯一状态是 LOCAL_READY，此标记仅用于软件验证，不属于教学素材。'}
const q:Question={id:'q1',kind:'single',stem:'请选择流程记录中出现的状态标记',options:['LOCAL_READY','LOCAL_WAIT','LOCAL_STOP','LOCAL_SKIP'],answer:'A',explanation:'对照记录中的连续文本进行核对。',evidence:[{chunkId:source.id,quote:'流程记录的唯一状态是 LOCAL_READY'}]}
const output=(question:Question=q)=>({status:'ready',note:'软件验证数据',questions:[question]})
const session:QuizSession={id:'quiz',courseId:'course',createdAt:'',settings,sources:[source],questions:[q],answers:{q1:'B'},reviews:{q1:gradeLocal(q,'B')},disputed:[],linkedDocuments:[],status:'submitted',note:''}
describe('资料驱动出题校验',()=>{
  it('接受题型完整且引文真实存在的结构',()=>{expect(validateQuiz(output(),settings,[source]).questions).toHaveLength(1)})
  it('阻止伪造来源和原文中不存在的引文',()=>{
    expect(()=>validateQuiz(output({...q,evidence:[{chunkId:'missing',quote:'不存在的依据文本片段'}]}),settings,[source])).toThrow('原文依据')
    expect(()=>validateQuiz(output({...q,evidence:[{chunkId:source.id,quote:'不存在的依据文本片段'}]}),settings,[source])).toThrow('原文依据')
  })
  it('阻止重复题目、重复选项、错误参考选项和错误题型',()=>{
    expect(()=>validateQuiz({status:'ready',note:'',questions:[q,q]},{...settings,count:2},[source])).toThrow('重复题目')
    expect(()=>validateQuiz(output({...q,options:['A','A','B','C']}),settings,[source])).toThrow('选项')
    expect(()=>validateQuiz(output({...q,answer:'E'}),settings,[source])).toThrow('选项')
    expect(()=>validateQuiz(output(),{...settings,kind:'short'},[source])).toThrow('题型')
  })
  it('资料不足或题量不足时不拼凑题目',()=>{
    expect(()=>validateQuiz({status:'insufficient',note:'资料不足',questions:[]},settings,[source])).toThrow('资料不足')
    expect(()=>validateQuiz(output(),{...settings,count:2},[source])).toThrow('数量')
  })
  it('简答点评必须一一对应，使用本题真实来源',()=>{
    const question={...q,kind:'short' as const,options:[]}
    const review={questionId:'q1',verdict:'partial',feedback:'请对照原文重新核对记录。',evidence:q.evidence}
    expect(validateReviews({reviews:[review]},[question],[source])).toHaveLength(1)
    expect(()=>validateReviews({reviews:[{...review,questionId:'other'}]},[question],[source])).toThrow('来源校验')
    expect(()=>validateReviews({reviews:[review,review]},[question],[source])).toThrow('数量')
  })
})
describe('作答与回顾边界',()=>{
  it('单选按参考答案核对，简答不使用字符串匹配评分，空答不判薄弱',()=>{
    expect(gradeLocal(q,'A').verdict).toBe('correct')
    expect(gradeLocal(q,'B').verdict).toBe('incorrect')
    expect(gradeLocal(q,'').verdict).toBe('ungraded')
    expect(gradeLocal({...q,kind:'short'},'A').verdict).toBe('ungraded')
  })
  it('只有已答且无异议的错题进入薄弱项',()=>{
    expect(weakDocuments(session)).toEqual(['doc-a'])
    expect(weakDocuments({...session,disputed:['q1']})).toEqual([])
    expect(weakDocuments({...session,answers:{}})).toEqual([])
  })
  it('来源选择不会跨资料范围，检索无结果时不返回无关内容',()=>{
    const chunks:Chunk[]=[{id:'chunk-a',documentId:'doc-a',courseId:'c',text:source.text,page:1,order:0},{id:'chunk-b',documentId:'doc-b',courseId:'c',text:'另外一份占位文档用于隔离验证。',page:1,order:0}]
    expect(selectQuizSources(chunks,['doc-a'],'',{'doc-a':'文档'}).map(s=>s.id)).toEqual(['chunk-a'])
    expect(selectQuizSources(chunks,['doc-a'],'ABSENT_KEYWORD',{})).toEqual([])
    expect(selectQuizSources(chunks,['doc-a'],'',{},undefined,undefined,['chunk-b']).some(s=>s.id==='chunk-b')).toBe(false)
  })
})
