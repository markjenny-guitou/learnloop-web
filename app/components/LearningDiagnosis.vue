<script setup lang="ts">
import type { QuizSession } from '../../shared/quiz'
import type { FollowUp } from '../../shared/investigation'
const props=defineProps<{session:QuizSession;sessions:QuizSession[];busy:boolean;configured:boolean}>()
const emit=defineEmits<{diagnose:[reasoning:string];retry:[proposal:FollowUp];source:[id:string];open:[id:string]}>()
const studied=ref(false)
const reasoning=ref(props.session.diagnosis?.studentExplanation??'')
watch(()=>props.session.id,()=>{studied.value=false;reasoning.value=props.session.diagnosis?.studentExplanation??''})
const eligible=computed(()=>props.session.questions.filter(q=>props.session.answers[q.id]?.trim() && !props.session.disputed.includes(q.id) && ['incorrect','partial'].includes(props.session.reviews[q.id]?.verdict??'')))
const usable=computed(()=>props.session.diagnosis?.items.filter(i=>i.category!=='暂无法判断' && !props.session.disputed.includes(i.questionId))??[])
const children=computed(()=>props.sessions.filter(s=>s.followUp?.sessionId===props.session.id))
const parent=computed(()=>props.sessions.find(s=>s.id===props.session.followUp?.sessionId))
function retry(){if(!usable.value.length || !studied.value)return;emit('retry',{sessionId:props.session.id,questionIds:usable.value.map(i=>i.questionId),target:usable.value.map(i=>i.target).join('；').slice(0,300),studiedAt:new Date().toISOString()})}
</script>
<template>
  <section class="panel evidence-panel diagnosis-panel">
    <div class="section-title"><h2><Icon name="Target" :size="18"/>从错答到下一次验证</h2><span class="quiet-tag">诊断 → 补学 → 复测</span></div>
    <p class="muted">结合本次作答与资料分析可能原因。模型诊断可以有误；不把答对次数解释为精确掌握率。</p>
    <div v-if="session.followUp" class="research-notice">本次是针对性复测 · {{session.followUp.target}}<br/>{{session.followUp.studiedAt?'已记录本人补学确认。':'未记录补学完成确认。'}}<button v-if="parent" class="text-button" @click="emit('open',parent.id)">查看原练习</button><span v-else>原练习已删除，保留本次复测记录。</span></div>
    <label class="field-label" for="diagnosis-reasoning">补充解题思路（选填，可标明题号）</label><textarea id="diagnosis-reasoning" v-model="reasoning" class="form-input" rows="3" maxlength="1500" :disabled="busy" placeholder="只有错选或简短答案时，可能无法判断原因；可补充当时的思路。"/>
    <button class="button secondary" :disabled="busy || !configured || !eligible.length" @click="emit('diagnose',reasoning)"><Icon name="Sparkles" :size="16"/>{{session.diagnosis?'重新分析错误原因':'分析错误原因'}}<span>（{{eligible.length}} 题）</span></button>
    <p v-if="!eligible.length" class="form-help">暂无可诊断错答，未作答、未评价和有异议的题目均排除。</p>
    <div v-if="session.diagnosis" class="diagnosis-items">
      <article v-for="item in session.diagnosis.items" :key="item.questionId" class="research-card">
        <div class="section-title"><strong>第 {{session.questions.findIndex(q=>q.id===item.questionId)+1}} 题 · {{item.category}}</strong><span class="quiet-tag">辅助判断</span></div>
        <h3>{{item.target}}</h3><MarkdownContent :text="item.reason"/><div class="research-notice"><strong>补学行动</strong><MarkdownContent :text="item.action"/></div>
        <details><summary>核对诊断依据（{{item.evidence.length}}）</summary><div v-for="(e,index) in item.evidence" :key="index"><blockquote>{{e.quote}}</blockquote><button class="text-button" @click="emit('source',e.chunkId)">打开来源片段 <Icon name="ArrowUpRight" :size="13"/></button></div><p v-if="!item.evidence.length">没有足够依据，本项不用于自动组织复测。</p></details>
      </article>
      <label v-if="usable.length" class="research-check"><input v-model="studied" type="checkbox" :disabled="busy"/>我已核对相关原文，并完成本次补学</label>
      <button class="button dark" :disabled="busy || !studied || !usable.length" @click="retry">准备针对性复测<Icon name="ArrowRight" :size="16"/></button>
      <small class="form-help">这里只准备范围与目标，仍需在配置区确认生成；复测不重复原题题干。</small>
    </div>
    <div v-if="children.length" class="research-notice"><strong>后续验证记录</strong><div v-for="child in children" :key="child.id" class="research-history"><span>{{new Date(child.createdAt).toLocaleString('zh-CN')}} · {{child.questions.length}} 题 · {{child.status==='submitted'?'已交卷':'进行中'}}</span><button class="text-button" @click="emit('open',child.id)">查看复测</button></div><small>原练习与复测题目不同，仅记录同一目标的表现变化，不据此推断学习效果。</small></div>
  </section>
</template>
