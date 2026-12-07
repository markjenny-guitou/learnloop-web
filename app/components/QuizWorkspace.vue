<script setup lang="ts">
import type { LearningStore } from '../composables/useLearning'
import type { QuizSettings, QuizSource, Question } from '../../shared/quiz'
import { weakDocuments } from '../../shared/quiz'
import type { FollowUp } from '../../shared/investigation'
const props=defineProps<{store:LearningStore}>()
const emit=defineEmits<{navigate:[view:string]}>()
const quiz=useQuiz(props.store)
const route = useRoute()
const {sessions,active,activeId,busy,phase,error,received}=quiz
const settings=reactive<QuizSettings>({count:3,kind:'mixed',difficulty:'基础理解',target:''})
const selectedIds=ref<string[]>([])
const preferredIds=ref<string[]>([])
const evidence=ref<QuizSource|null>(null)
const deletionId=ref('')
const questionIndex=ref(0)
const followUp=ref<FollowUp>()
const question=computed(()=>active.value?.questions[questionIndex.value])
const answered=computed(()=>active.value?Object.values(active.value.answers).filter(a=>a.trim()).length:0)
const pendingShort=computed(()=>active.value?.questions.some(q=>q.kind==='short' && active.value?.answers[q.id]?.trim() && active.value.reviews[q.id]?.verdict==='ungraded'))
const weak=computed(()=>active.value?weakDocuments(active.value):[])
const totals=computed(()=>{const values=Object.values(active.value?.reviews??{});return {correct:values.filter(r=>r.verdict==='correct').length,partial:values.filter(r=>r.verdict==='partial').length,incorrect:values.filter(r=>r.verdict==='incorrect').length,ungraded:values.filter(r=>r.verdict==='ungraded').length}})
const name=(id:string)=>props.store.materials.value.find(m=>m.id===id)?.name??'来源已移除'
function toggleDocument(id:string){followUp.value=undefined;selectedIds.value=selectedIds.value.includes(id)?selectedIds.value.filter(i=>i!==id):[...selectedIds.value,id].slice(0,6);preferredIds.value=[]}
async function generate(){await quiz.generate({...settings},[...selectedIds.value],[...preferredIds.value],followUp.value);questionIndex.value=0}
function prepareDiagnosis(proposal:FollowUp){
  if(!active.value)return
  followUp.value=proposal;selectedIds.value=[...new Set(active.value.questions.filter(q=>proposal.questionIds.includes(q.id)).flatMap(q=>sourceFor(q).map(s=>s.documentId)))].slice(0,6)
  preferredIds.value=active.value.questions.filter(q=>proposal.questionIds.includes(q.id)).flatMap(q=>q.evidence.map(e=>e.chunkId))
  settings.target=proposal.target;settings.count=2;settings.kind='mixed';props.store.notify('复测范围与目标已准备，请在配置区确认生成')
}
function openSession(id:string){activeId.value=id;questionIndex.value=0;evidence.value=null}
function openEvidence(id:string){evidence.value=active.value?.sources.find(s=>s.id===id)??null}
function sourceFor(q:Question){return active.value?.sources.filter(s=>q.evidence.some(e=>e.chunkId===s.id))??[]}
function prepareRetry(){
  followUp.value=undefined
  if(!active.value)return
  const old=active.value
  selectedIds.value=weak.value
  preferredIds.value=old.questions.filter(q=>!old.disputed.includes(q.id) && ['incorrect','partial'].includes(old.reviews[q.id]?.verdict??'')).flatMap(q=>q.evidence.map(e=>e.chunkId))
  settings.target='';settings.count=Math.min(3,old.questions.length);settings.kind=old.settings.kind
  props.store.notify('已选中薄弱项来源片段，点击生成练习再练一次')
}
async function linkReview(id:string){if(await quiz.sendToReview(id))emit('navigate','review')}
async function applyAgentProposal(){
  const proposal=props.store.practiceProposal.value;if(!proposal)return
  const parent=sessions.value.find(s=>s.id===proposal.sessionId)
  if(!parent?.diagnosis || proposal.questionIds.some(id=>parent.disputed.includes(id))){props.store.notify('草案依据已失效，请重新诊断');return}
  activeId.value=parent.id;await nextTick();prepareDiagnosis(proposal);props.store.practiceProposal.value=undefined
}
watch(()=>props.store.courseId.value,()=>{selectedIds.value=[];preferredIds.value=[];evidence.value=null;questionIndex.value=0})
watch(()=>props.store.currentMaterials.value.map(m=>m.id).join(','),()=>{selectedIds.value=selectedIds.value.filter(id=>props.store.currentMaterials.value.some(m=>m.id===id))})
watch(activeId,()=>{questionIndex.value=0})
watch([sessions, () => route.query.session], ([items, id], previous) => {
  if (activeId.value && id === previous?.[1]) return
  if (typeof id === 'string' && items.some(session => session.id === id && session.courseId === props.store.courseId.value)) openSession(id)
}, { immediate: true })
watch(()=>settings.target,value=>{if(followUp.value && value!==followUp.value.target)followUp.value=undefined})
</script>

<template>
  <div class="quiz-workspace">
    <div class="page-heading"><div><div class="eyebrow">PRACTICE WITH EVIDENCE</div><h1>智慧出题 <span class="beta-tag">资料驱动</span></h1><p>从你的资料出发，让练习有依据，让回顾有方向。</p></div><span class="model-state" :class="{connected:store.ai.value.configured}"><i />{{store.ai.value.configured?'模型已配置 · 按需调用':'连接模型后开启出题'}}</span></div>
    <div class="quiz-flow"><span><b>01</b>选资料与目标</span><Icon name="ArrowRight" :size="14"/><span><b>02</b>基于证据出题</span><Icon name="ArrowRight" :size="14"/><span><b>03</b>作答与核对</span><Icon name="ArrowRight" :size="14"/><span><b>04</b>反馈回到计划</span></div>
    <div class="quiz-layout">
      <aside class="quiz-config panel">
        <div v-if="store.practiceProposal.value" class="research-notice"><strong>助手提出的复测草案</strong><p>{{store.practiceProposal.value.target}}</p><button class="text-button" :disabled="busy" @click="applyAgentProposal">应用到练习配置</button></div>
        <div v-if="followUp" class="research-notice">针对性复测：{{followUp.target}}<button class="text-button" @click="followUp=undefined">取消关联</button></div>
        <div class="section-title"><h2><Icon name="Settings2" :size="17"/>定制这次练习</h2></div>
        <label class="field-label">资料范围 <small>已选 {{selectedIds.length}} / 6</small></label>
        <div v-if="!store.currentMaterials.value.length" class="quiz-no-materials"><Icon name="FolderOpen" :size="25"/><p>请先上传自己的学习资料</p><button class="text-button green" @click="emit('navigate','materials')">前往资料库<Icon name="ArrowRight" :size="14"/></button></div>
        <div v-else class="quiz-documents"><label v-for="material in store.currentMaterials.value" :key="material.id"><input type="checkbox" :checked="selectedIds.includes(material.id)" :disabled="busy || (!selectedIds.includes(material.id) && selectedIds.length>=6)" @change="toggleDocument(material.id)"/><span>{{material.name}}<small>{{material.chunkCount}} 个片段</small></span></label></div>
        <label class="field-label" for="quiz-target">练习目标 <small>选填</small></label><textarea id="quiz-target" v-model="settings.target" rows="2" maxlength="300" class="form-input" placeholder="输入希望检索的主题或关键词；留空则分散选取资料片段" :disabled="busy"/>
        <div v-if="preferredIds.length" class="quiz-retry-label"><Icon name="Target" :size="14"/>已优先关联上次薄弱项的原文片段<button class="text-button" :disabled="busy" @click="preferredIds=[]">清除</button></div>
        <label class="field-label" for="quiz-kind">题型</label><select id="quiz-kind" v-model="settings.kind" class="form-input" :disabled="busy"><option value="mixed">单选 + 简答</option><option value="single">单选题</option><option value="short">简答题</option></select>
        <div class="form-columns"><div><label class="field-label" for="quiz-count">题量</label><select id="quiz-count" v-model.number="settings.count" class="form-input" :disabled="busy"><option v-for="n in 5" :key="n" :value="n">{{n}} 题</option></select></div><div><label class="field-label" for="quiz-difficulty">练习层次</label><select id="quiz-difficulty" v-model="settings.difficulty" class="form-input" :disabled="busy"><option>基础理解</option><option>联系分析</option></select></div></div>
        <button class="button dark full" :disabled="busy || !store.ready.value || !store.ai.value.configured || !selectedIds.length" @click="generate"><Icon name="Sparkles" :size="16"/>{{sessions.length?'生成新的练习':'生成我的练习'}}</button>
        <p class="quiz-privacy">将发送选中的相关片段到模型服务。最多选取 10 个片段，不代表覆盖全文。生成的题目和作答仅存于当前浏览器。</p>
        <button v-if="!store.ai.value.configured" class="text-button green" @click="emit('navigate','settings')">查看模型连接方式<Icon name="ArrowRight" :size="14"/></button>
      </aside>
      <div class="quiz-main">
        <div v-if="busy" class="quiz-progress panel" role="status"><Icon name="LoaderCircle" :size="22" class="spin"/><div><strong>{{phase}}</strong><p>{{received?`已接收 ${received} 个结构化输出字符，完整校验后才展示结果`:'仅使用当前选择的资料，不预置教学题目'}}</p></div><button class="button secondary" @click="quiz.cancel">停止</button></div>
        <div v-if="error" class="error-banner" role="alert"><Icon name="AlertCircle" :size="17"/><span>{{error}}</span><button class="icon-button" aria-label="关闭练习提示" @click="error='' "><Icon name="X" :size="15"/></button></div>
        <section v-if="!active" class="panel quiz-welcome"><span class="assistant-logo"><Icon name="BookOpenCheck" :size="33"/></span><span class="eyebrow">YOUR MATERIALS → YOUR PRACTICE</span><h2>每一道题，都能回到原文。</h2><p>选好资料和练习目标，开始一次有依据的自测。<br>不追求刷题数量，更关注理解与下一步行动。</p><div class="quiz-value-grid"><div><Icon name="Link" :size="21"/><strong>依据可追溯</strong><span>逐字引文与来源片段校验</span></div><div><Icon name="ShieldCheck" :size="21"/><strong>反馈可核对</strong><span>参考答案、解析与异议标记</span></div><div><Icon name="RefreshCw" :size="21"/><strong>回到学习计划</strong><span>由你确认薄弱项与回顾需求</span></div></div><div class="quiz-boundary"><Icon name="CircleHelp" :size="15"/><span>{{store.ai.value.configured?'资料不足或校验失败时会停止出题，不拼凑结果。':'当前未连接模型，不会展示模拟题目或虚构成绩。'}}</span></div></section>
        <template v-else>
          <section class="panel quiz-session-header"><div><span class="eyebrow">{{active.status==='answering'?'OPEN-BOOK SELF PRACTICE':'REFLECT ON THIS PRACTICE'}}</span><h2>{{active.status==='answering'?'把理解，写成自己的答案':'看见差距，再向前一步'}}</h2><p>{{active.settings.difficulty}} · {{active.questions.length}} 题 · {{new Date(active.createdAt).toLocaleString('zh-CN')}}</p></div><span class="status-badge">{{active.status==='answering'?`已作答 ${answered}/${active.questions.length}`:'已交卷 · 仅供学习参考'}}</span></section>
          <div v-if="active.status==='submitted'" class="quiz-result-stats"><span><strong>{{totals.correct}}</strong>核对一致</span><span><strong>{{totals.partial}}</strong>部分符合</span><span><strong>{{totals.incorrect}}</strong>需要回顾</span><span><strong>{{totals.ungraded}}</strong>未评价</span></div>
          <div class="quiz-question-nav"><button v-for="(q,index) in active.questions" :key="q.id" :class="{selected:questionIndex===index,answered:active.answers[q.id]?.trim()}" :aria-label="`第 ${index+1} 题`" @click="questionIndex=index">{{index+1}}<i v-if="active.disputed.includes(q.id)"/></button><span>{{active.status==='answering'?'作答自动保存，刷新后可继续选择此练习':'选择题号查看原文与解析'}}</span></div>
          <article v-if="question" class="panel quiz-question" :key="question.id">
            <div class="section-title"><span class="quiz-question-number">QUESTION {{String(questionIndex+1).padStart(2,'0')}}</span><span class="status-badge">{{question.kind==='single'?'单项选择':'简答自测'}}</span></div>
            <MarkdownContent :text="question.stem"/>
            <div v-if="question.kind==='single'" class="quiz-options"><label v-for="(option,index) in question.options" :key="index" :class="{selected:active.answers[question.id]===String.fromCharCode(65+index),correct:active.status==='submitted' && question.answer===String.fromCharCode(65+index),incorrect:active.status==='submitted' && active.answers[question.id]===String.fromCharCode(65+index) && question.answer!==String.fromCharCode(65+index)}"><input type="radio" :name="question.id" :value="String.fromCharCode(65+index)" :checked="active.answers[question.id]===String.fromCharCode(65+index)" :disabled="active.status!=='answering' || busy" @change="quiz.saveAnswer(question.id,String.fromCharCode(65+index))"/><span class="option-letter">{{String.fromCharCode(65+index)}}</span><MarkdownContent :text="option"/><span v-if="active.status==='submitted'" class="quiz-option-flags"><small v-if="active.answers[question.id]===String.fromCharCode(65+index)">你的选择</small><small v-if="question.answer===String.fromCharCode(65+index)">参考选项</small></span></label></div>
            <textarea v-else class="form-input quiz-answer" :value="active.answers[question.id]??''" :disabled="active.status!=='answering' || busy" rows="6" maxlength="3000" aria-label="简答题作答" placeholder="用自己的话作答。交卷后再查看参考要点。" @input="quiz.saveAnswer(question.id,($event.target as HTMLTextAreaElement).value)"/>
            <div class="quiz-source-links"><span><Icon name="Link" :size="13"/>引文位置已核对</span><button v-for="source in sourceFor(question)" :key="source.id" @click="openEvidence(source.id)">{{source.name}} · 第 {{source.page}} 页／段<Icon name="ArrowUpRight" :size="12"/></button></div>
            <QuizAssessment v-if="active.status==='submitted'" :question="question" :answer="active.answers[question.id]??''" :review="active.reviews[question.id]" :created-at="active.createdAt" :disputed="active.disputed.includes(question.id)" :disabled="busy" @dispute="quiz.toggleDispute(question.id)"/>
            <div class="quiz-question-footer"><button class="button secondary" :disabled="questionIndex===0" @click="questionIndex--"><Icon name="ChevronLeft" :size="15"/>上一题</button><button v-if="questionIndex<active.questions.length-1" class="button secondary" @click="questionIndex++">下一题<Icon name="ChevronRight" :size="15"/></button><button v-else-if="active.status==='answering'" class="button dark" :disabled="busy" @click="quiz.submit">交卷并查看反馈<Icon name="Check" :size="15"/></button></div>
          </article>
          <LearningDiagnosis v-if="active.status==='submitted'" :session="active" :sessions="sessions" :busy="busy" :configured="store.ai.value.configured" @diagnose="quiz.diagnose" @retry="prepareDiagnosis" @source="openEvidence" @open="openSession"/>
          <div v-if="active.status==='submitted'" class="quiz-boundary">
            <Icon name="Target" :size="17"/>
            <span>想核对解题过程？用讲义建立实验，先预测，再逐步核对结果。</span>
            <button type="button" class="button secondary" @click="emit('navigate','lab')">打开理解验证</button>
          </div>
          <div v-if="active.status==='answering'" class="quiz-practice-note"><Icon name="CircleHelp" :size="15"/>开卷练习允许查阅来源。未作答题不会用于薄弱项判断，交卷后不能修改答案。</div>
          <div v-if="active.status==='submitted' && pendingShort" class="quiz-boundary"><Icon name="CircleHelp" :size="17"/><span>部分简答题尚未完成点评，已保存作答与其他结果。</span><button class="button secondary" :disabled="busy || !store.ai.value.configured" @click="quiz.submit">重试简答点评</button></div>
          <section v-if="active.status==='submitted'" class="panel quiz-next-step"><div class="section-title"><h2><Icon name="Leaf" :size="18"/>让练习成为下一步的依据</h2><button class="text-button green" :disabled="!weak.length || busy" @click="prepareRetry">围绕薄弱项再练<Icon name="ArrowRight" :size="15"/></button></div><p>这次表现不等于知识掌握率。只有你确认的回顾需求，才会进入学习反馈；不会自动改动计划。</p><div v-if="!weak.length" class="quiz-neutral">暂无可关联的薄弱项。未作答、未评价和有异议的题目均不计入。</div><div v-for="id in weak" :key="id" class="quiz-weak-row"><span><Icon name="FileText" :size="16"/>{{name(id)}}</span><button class="button secondary" :disabled="busy || active.linkedDocuments.includes(id)" @click="linkReview(id)">{{active.linkedDocuments.includes(id)?'已关联回顾':'我确认需要回顾'}}</button></div></section>
        </template>
      </div>
    </div>
    <section class="panel quiz-history"><div class="section-title"><h2><Icon name="Clock3" :size="18"/>我的练习记录 <span class="count-pill">{{sessions.length}}</span></h2><span class="muted">当前空间 · 浏览器本地保存</span></div><div v-if="!sessions.length" class="small-empty">尚无练习记录，题目会在你上传资料并主动生成后出现。</div><div v-for="session in sessions" :key="session.id" class="quiz-history-row"><button class="quiz-history-open" :disabled="busy" @click="openSession(session.id)"><span class="file-icon"><Icon name="BookOpenCheck" :size="20"/></span><span><strong>{{session.questions.length}} 题 · {{session.settings.difficulty}}<small>{{session.status==='answering'?'继续作答':'查看反馈'}}</small></strong><small>{{new Date(session.createdAt).toLocaleString('zh-CN')}} · {{[...new Set(session.sources.map(s=>s.name))].join('、')}}</small></span><Icon name="ArrowUpRight" :size="17"/></button><button class="icon-button danger" :disabled="busy" aria-label="删除练习记录" @click="deletionId=session.id"><Icon name="Trash2" :size="16"/></button></div></section>
    <p class="quiz-bottom-note">题目、参考答案和简答点评由模型辅助生成，逐字引文校验不等于结论正确。请核对原文。本功能用于个人学习，不作为正式考试或教师评分。</p>
    <AppModal :open="Boolean(evidence)" title="核对本题原文依据" wide @close="evidence=null"><template v-if="evidence"><div class="quiz-evidence-heading"><Icon name="FileText" :size="18"/><strong>{{evidence.name}}</strong><span>第 {{evidence.page}} 页／段</span></div><p class="quiz-evidence-text">{{evidence.text}}</p><p class="form-help">显示本次出题选取的原文片段，不代表已覆盖整份资料。</p></template></AppModal>
    <AppModal :open="Boolean(deletionId)" title="删除这次练习？" @close="deletionId=''"><p class="modal-intro">题目、作答和点评将从本地删除。已由你确认的学习反馈保留为历史记录。</p><div class="modal-actions"><button class="button secondary" @click="deletionId=''">保留</button><button class="button danger-button" @click="quiz.remove(deletionId); deletionId=''">确认删除</button></div></AppModal>
  </div>
</template>
