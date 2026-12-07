import type { QuizSession, QuizSettings } from '../../shared/quiz'
import { gradeLocal, selectQuizSources, validateQuiz, validateReviews, weakDocuments } from '../../shared/quiz'
import { uid } from '../../shared/learning'
import { db } from '../lib/database'
import { requestQuiz } from '../lib/quiz-stream'
import type { LearningStore } from './useLearning'
import { searchMaterials } from '../lib/retrieval'
import { validateDiagnosisReport, type FollowUp } from '../../shared/investigation'

export function useQuiz(store: LearningStore) {
  const sessions=ref<QuizSession[]>([])
  const activeId=ref('')
  const active=computed(()=>sessions.value.find(q=>q.id===activeId.value))
  const busy=ref(false);const phase=ref('');const error=ref('');const received=ref(0)
  let abort:AbortController|undefined
  let disposed=false
  async function load(){const id=store.courseId.value;const items=await db.quizzes.where('courseId').equals(id).toArray();if(!disposed && id===store.courseId.value)sessions.value=items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))}
  function cancel(){abort?.abort()}
  async function run(action:(signal:AbortSignal,courseId:string)=>Promise<void>){
    if(busy.value)return
    busy.value=true;error.value='';received.value=0;abort=new AbortController();const id=store.courseId.value
    try{await action(abort.signal,id)}catch(err){if(!disposed && id===store.courseId.value)error.value=abort.signal.aborted?'已停止，本次未完成的生成或点评不会写入。':err instanceof Error?err.message:'处理失败，请重试。'}
    finally{busy.value=false;phase.value='';await load()}
  }
  function requireCurrent(signal:AbortSignal,id:string){if(signal.aborted || disposed || id!==store.courseId.value)throw new DOMException('Aborted','AbortError')}
  async function generate(settings:QuizSettings,documentIds:string[],preferredIds:string[]=[],followUp?:FollowUp){
    await run(async(signal,id)=>{
      if(!store.ai.value.configured)throw new Error('请先连接模型。系统不会使用预置题库或模拟题目。')
      if(!documentIds.length || documentIds.length>6)throw new Error('请选择 1–6 份当前空间的资料')
      const parent=followUp?await db.quizzes.get(followUp.sessionId):undefined
      if(followUp && (!followUp.studiedAt || !Number.isFinite(Date.parse(followUp.studiedAt)) || Date.parse(followUp.studiedAt)>Date.now()+60000))throw new Error('请先核对原文并确认补学，再生成关联复测')
      if(followUp && (!parent || parent.courseId!==id || parent.status!=='submitted' || !followUp.questionIds.length || followUp.questionIds.some(qid=>!parent.diagnosis?.items.some(item=>item.questionId===qid && item.category!=='暂无法判断') || parent.disputed.includes(qid))))throw new Error('原诊断已失效或存在异议，请重新诊断后再复测')
      const materials=store.currentMaterials.value
      if(documentIds.some(doc=>!materials.some(m=>m.id===doc)))throw new Error('所选资料已失效，请重新选择')
      phase.value='筛选资料依据'
      const chunks=(await store.getChunks()).filter(c=>documentIds.includes(c.documentId))
      const report=settings.target.trim()?await searchMaterials(chunks,settings.target,store.ai.value,{signal,limit:10,rerank:Boolean(store.ai.value.rerankModel)}):undefined
      const sources=selectQuizSources(chunks,documentIds,settings.target,Object.fromEntries(materials.map(m=>[m.id,m.name])),undefined,store.ai.value.embeddingModel,preferredIds,report?.results.map(r=>r.chunk))
      if(!sources.length)throw new Error('当前资料没有匹配目标的有效文本，请调整目标或补充资料')
      requireCurrent(signal,id);phase.value=`已选取 ${sources.length} 个资料片段，模型正在组织题目`
      const output=await requestQuiz({mode:'generate',settings,sources,avoidStems:parent?.questions.map(q=>q.stem)??[]},signal,n=>{received.value=n})
      requireCurrent(signal,id);phase.value='校验题型、数量、重复题与逐字引文'
      const result=validateQuiz(output,settings,sources)
      if(parent && result.questions.some(q=>parent.questions.some(old=>old.stem.replace(/\s/g,'')===q.stem.replace(/\s/g,''))))throw new Error('复测题目重复了原题，未保存，请重新生成')
      const session:QuizSession={id:uid(),courseId:id,createdAt:new Date().toISOString(),settings:{...settings},sources,questions:result.questions.map(q=>({...q,id:uid()})),answers:{},reviews:{},disputed:[],linkedDocuments:[],status:'answering',note:result.note}
      if(followUp)session.followUp={...followUp,questionIds:[...followUp.questionIds]}
      await db.transaction('rw',[db.materials,db.quizzes,db.labMaterialVersions],async()=>{
        requireCurrent(signal,id)
        const ids=await db.materials.where('courseId').equals(id).primaryKeys()
        const versions=await db.labMaterialVersions.where('courseId').equals(id).toArray()
        if(documentIds.some(doc=>!ids.includes(doc) || versions.some(version=>version.previousId===doc)))throw new Error('生成期间资料发生变化，请重新出题')
        if(followUp){const currentParent=await db.quizzes.get(followUp.sessionId);if(!currentParent?.diagnosis || followUp.questionIds.some(qid=>currentParent.disputed.includes(qid) || !currentParent.diagnosis?.items.some(item=>item.questionId===qid)))throw new Error('生成期间诊断已变化，未保存复测')}
        await db.quizzes.add(session)
      })
      activeId.value=session.id;store.notify('练习已生成并保存，答案将在交卷后显示')
    })
  }
  async function saveAnswer(questionId:string,answer:string){
    const session=active.value;if(!session || session.status!=='answering' || busy.value)return
    const id=session.id;const value=answer.slice(0,3000);session.answers[questionId]=value
    try{await db.transaction('rw',db.quizzes,async()=>{const saved=await db.quizzes.get(id);if(saved?.status==='answering' && saved.questions.some(q=>q.id===questionId)){saved.answers[questionId]=value;await db.quizzes.put(saved)}})}catch{error.value='作答保存失败，请检查浏览器存储后重试'}
  }
  async function submit(){
    if(!active.value || busy.value)return
    const sessionId=active.value.id
    await run(async(signal,id)=>{
      phase.value='保存作答与单选核对结果'
      let session=await db.quizzes.get(sessionId)
      if(!session || session.courseId!==id)throw new Error('练习记录不存在')
      if(session.status==='answering'){
        session.status='submitted'
        session.reviews=Object.fromEntries(session.questions.map(q=>[q.id,gradeLocal(q,session!.answers[q.id]??'')]))
        await db.quizzes.put(session);await load()
      }
      const questions=session.questions.filter(q=>q.kind==='short' && session!.answers[q.id]?.trim() && session!.reviews[q.id]?.verdict==='ungraded')
      if(!questions.length)return
      if(!store.ai.value.configured)throw new Error('客观核对已保存，简答点评需要模型连接；可以稍后重试')
      phase.value=`模型正在点评 ${questions.length} 道简答题`
      const sources=session.sources.filter(s=>questions.some(q=>q.evidence.some(e=>e.chunkId===s.id)))
      const raw=await requestQuiz({mode:'review',settings:session.settings,sources,responses:questions.map(q=>({question:q,answer:session!.answers[q.id]}))},signal,n=>{received.value=n})
      requireCurrent(signal,id)
      const reviews=validateReviews(raw,questions,sources)
      await db.transaction('rw',db.quizzes,async()=>{
        requireCurrent(signal,id)
        const saved=await db.quizzes.get(sessionId)
        if(!saved || saved.status!=='submitted')throw new Error('练习已删除，未保存点评')
        for(const review of reviews)saved.reviews[review.questionId]={...review,method:'model'}
        await db.quizzes.put(saved)
      })
      store.notify('辅助点评已保存，请结合原文核对')
    })
  }
  async function toggleDispute(questionId:string){
    const id=active.value?.id;if(!id || busy.value)return
    try{await db.transaction('rw',db.quizzes,async()=>{const saved=await db.quizzes.get(id);if(!saved || saved.courseId!==store.courseId.value || saved.status!=='submitted')return;saved.disputed=saved.disputed.includes(questionId)?saved.disputed.filter(q=>q!==questionId):[...saved.disputed,questionId];delete saved.diagnosis;await db.quizzes.put(saved)});await load()}catch{error.value='保存异议失败，请重试'}
  }
  async function sendToReview(documentId:string){
    const sessionId=active.value?.id;if(!sessionId || busy.value)return false
    let success=false
    await run(async(_signal,id)=>{
      await db.transaction('rw',[db.quizzes,db.materials,db.events],async()=>{
        const saved=await db.quizzes.get(sessionId);const material=await db.materials.get(documentId)
        if(!saved || saved.courseId!==id || !material || material.courseId!==id || !weakDocuments(saved).includes(documentId))throw new Error('该资料当前没有可关联的错题，或来源已失效')
        if(saved.linkedDocuments.includes(documentId))throw new Error('这份资料已关联回顾，避免重复记录')
        await db.events.add({id:uid(),courseId:id,type:'feedback',documentId,quizId:sessionId,label:`练习后确认需要回顾 · ${material.name}`,value:'有点吃力',createdAt:new Date().toISOString()})
        saved.linkedDocuments.push(documentId);await db.quizzes.put(saved);success=true
      })
      await store.refresh();store.notify('已记录你确认的回顾需求，可前往学习回顾生成调整建议')
    })
    return success
  }
  async function remove(id:string){if(busy.value)return;await db.transaction('rw',db.quizzes,async()=>{const item=await db.quizzes.get(id);if(item?.courseId===store.courseId.value)await db.quizzes.delete(id)});if(activeId.value===id)activeId.value='';await load()}
  async function diagnose(reasoning=''){
    const sessionId=activeId.value
    await run(async(signal,courseId)=>{
      const session=await db.quizzes.get(sessionId)
      if(!session || session.courseId!==courseId || session.status!=='submitted')throw new Error('请先交卷后再诊断')
      const questions=session.questions.filter(q=>session.answers[q.id]?.trim() && !session.disputed.includes(q.id) && ['incorrect','partial'].includes(session.reviews[q.id]?.verdict??''))
      if(!questions.length)throw new Error('没有可诊断的错答；未评价和有异议的题目不参与')
      if(!store.ai.value.configured)throw new Error('错误原因分析需要配置模型')
      phase.value='对照作答、参考与原文，分析可能的错误原因'
      const sources=session.sources.filter(s=>questions.some(q=>q.evidence.some(e=>e.chunkId===s.id)))
      const raw=await requestQuiz({mode:'diagnose',reasoning:reasoning.slice(0,1500),sources,responses:questions.map(question=>({question,answer:session.answers[question.id],verdict:session.reviews[question.id]!.verdict}))},signal,n=>{received.value=n},'/api/ai/investigate')
      const diagnosis=validateDiagnosisReport(raw,questions,sources)
      requireCurrent(signal,courseId)
      await db.transaction('rw',db.quizzes,async()=>{
        const saved=await db.quizzes.get(sessionId)
        if(!saved || saved.courseId!==courseId || questions.some(q=>saved.disputed.includes(q.id)))throw new Error('诊断期间题目范围已变化，未保存结果')
        saved.diagnosis={...diagnosis,studentExplanation:reasoning.slice(0,1500),createdAt:new Date().toISOString()};await db.quizzes.put(saved)
      })
      store.notify('诊断已保存，请核对依据后决定补学与复测')
    })
  }
  watch(store.courseId,()=>{cancel();sessions.value=[];activeId.value='';error.value='';load()})
  watch(()=>store.materials.value.map(m=>m.id).join(','),load)
  onMounted(load);onBeforeUnmount(()=>{disposed=true;cancel()})
  return {sessions,activeId,active,busy,phase,error,received,generate,saveAnswer,submit,toggleDispute,sendToReview,remove,cancel,diagnose}
}
