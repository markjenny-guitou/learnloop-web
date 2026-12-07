<script setup lang="ts">
import type { LearningStore } from '../composables/useLearning'
import type { ResearchEvidence } from '../../shared/research-agent'
import { useResearchAgent } from '../composables/useResearchAgent'

const props = defineProps<{ store: LearningStore }>()
const {
  goal, selected, consent, phase, plan, report, steps, traces, error, received,
  model, saved, saving, busy, prepare, execute, stop, save, exportReport
} = useResearchAgent(props.store)
const source = ref<ResearchEvidence>()
const status = { supported: '已有依据', partial: '依据不完整', insufficient: '资料不足' }
const duration = (ms: number) => ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
watch(() => props.store.courseId.value, () => { source.value = undefined })
watch(report, () => { source.value = undefined })
</script>

<template>
  <div class="research-agent">
    <div class="agent-intro">
      <div>
        <span class="eyebrow">FROM QUESTION TO EVIDENCE</span>
        <h2>一个问题，一条可追溯的研读路径。</h2>
        <p>拆成子问题，自主选择检索词，按证据补查。你决定范围，也决定何时保存。</p>
      </div>
      <span class="quiet-tag">只读工具 · 确认后执行</span>
    </div>
    <div class="research-agent-grid">
      <section class="panel evidence-panel agent-controls" aria-label="专题研读配置">
        <div class="section-title"><h2><Icon name="Link" :size="18"/>设计这次研读</h2></div>
        <label class="field-label" for="research-goal">想弄清楚的问题</label>
        <textarea id="research-goal" v-model="goal" class="form-input" rows="4" maxlength="1000" :disabled="busy || saving" placeholder="输入需要跨段落、跨资料查证的问题。平台只使用你选择的资料。"/>
        <fieldset class="agent-materials" :disabled="busy || saving">
          <legend class="field-label">授权资料范围 <span>{{selected.length}} / 12</span></legend>
          <label v-for="material in store.materials.value" :key="material.id" class="research-check">
            <input v-model="selected" type="checkbox" :value="material.id" :disabled="!selected.includes(material.id) && selected.length>=12"/>
            <span>{{material.name}}{{ store.supersededIds.value.has(material.id) ? ' · 历史版本' : '' }}<small>{{material.chunkCount}} 个片段</small></span>
          </label>
          <p v-if="!store.materials.value.length" class="muted">请先到“我的资料”上传自己的资料。</p>
        </fieldset>
        <label class="research-check">
          <input v-model="consent" type="checkbox" :disabled="busy || saving"/>
          <span>同意将问题、所选文件名及执行时检索到的片段发送给已配置模型。调用会消耗模型额度。</span>
        </label>
        <button class="button dark" :disabled="busy || saving || !consent || goal.trim().length<3 || !selected.length || !store.ai.value.configured" @click="prepare">
          <Icon :name="phase==='planning'?'LoaderCircle':'Sparkles'" :class="{spin:phase==='planning'}" :size="16"/>
          {{phase==='planning'?'正在拆解问题…':plan?'重新规划研读':'生成研读计划'}}
        </button>
        <p v-if="!store.ai.value.configured" class="research-notice">需要配置支持工具调用的对话模型。未接入模型时不会伪造研读计划。</p>
        <p class="form-help">最多3个子问题、每题2次检索、总计6次；停止后不会自动续跑或保存。修改问题或资料范围、离开模块会清空未保存结果。</p>
      </section>

      <div class="agent-results">
        <section v-if="!plan && !busy" class="panel evidence-panel agent-empty">
          <Icon name="Target" :size="34"/>
          <h2>从检索结果，走向研读过程。</h2>
          <p>先看计划，再确认执行。缺少资料时，保留缺口，不拼凑答案。</p>
          <ol>
            <li>模型提出可查证的子问题</li><li>你审阅、调整并确认</li>
            <li>模型调用工具检索与补查</li><li>逐项查看结论、原文与执行记录</li>
          </ol>
        </section>
        <section v-if="plan" class="panel evidence-panel agent-plan" aria-label="可审阅研读计划">
          <div class="section-title"><h2>{{plan.title}}</h2><span class="quiet-tag">{{phase==='awaiting'?'等待你的确认':'已确认范围'}}</span></div>
          <p class="form-help">{{phase==='awaiting'?'可调整子问题和目的；确认后模型才会读取所选资料片段。':'执行以此计划为准，以下展示检索与查证的行动说明。'}}</p>
          <div v-for="(question,index) in plan.questions" :key="question.id" class="agent-plan-item">
            <span class="agent-step-number">{{question.id}}</span>
            <div v-if="phase==='awaiting'">
              <label :for="`research-question-${index}`">子问题 {{index+1}}</label>
              <textarea :id="`research-question-${index}`" v-model="question.question" class="form-input" rows="2" maxlength="200" :disabled="saving"/>
              <label :for="`research-purpose-${index}`">查证目的</label>
              <input :id="`research-purpose-${index}`" v-model="question.purpose" class="form-input" maxlength="250" :disabled="saving"/>
            </div>
            <div v-else class="agent-confirmed-question"><h3>{{question.question}}</h3><p>{{question.purpose}}</p></div>
          </div>
          <button v-if="phase==='awaiting'" class="button dark" :disabled="!consent || saving" @click="execute"><Icon name="Play" :size="15"/>确认计划，开始研读</button>
        </section>

        <section v-if="traces.length" class="panel evidence-panel" aria-label="真实执行记录">
          <div class="section-title"><h2>执行记录</h2><button v-if="busy" class="button secondary small" @click="stop">停止执行</button><span v-else class="quiet-tag">{{steps.length}} / 6 次检索</span></div>
          <p v-if="busy" class="form-help" role="status">{{phase==='planning'?'正在生成可审阅计划':'模型决策与工具执行中'}}{{received?` · 本轮已接收 ${received} 个参数字符`:''}}。耗时取决于模型和资料规模。</p>
          <details class="agent-trace-disclosure" :open="busy || !report">
            <summary>查看 {{traces.length}} 步实际执行记录</summary>
            <ol class="agent-timeline">
              <li v-for="trace in traces" :key="trace.id" :data-state="trace.state">
                <Icon :name="trace.state==='running'?'LoaderCircle':trace.state==='error'?'AlertCircle':'Check'" :class="{spin:trace.state==='running'}" :size="16"/>
                <div><strong>{{trace.label}}</strong><p>{{trace.detail}}</p></div>
                <small v-if="trace.elapsedMs!==undefined">{{duration(trace.elapsedMs)}}</small>
              </li>
            </ol>
          </details>
          <p v-if="model" class="form-help">模型 {{model}} · 耗时为本次实际请求/检索用时，非模型质量评分。</p>
        </section>
        <p v-if="error" class="research-error agent-error" role="alert">{{error}}</p>

        <section v-if="report" class="panel evidence-panel agent-report" aria-label="专题研读报告">
          <div class="section-title"><h2>研读结果与资料缺口</h2><span class="quiet-tag">{{report.findings.length}} 个子问题</span></div>
          <p class="research-notice">原文由程序回填，编号与来源经过检查；模型对支持关系的判断仍可能出错。此报告基于检索片段，不代表全文总结或学习掌握率。</p>
          <article v-for="finding in report.findings" :key="finding.questionId" class="research-card" :data-status="finding.status">
            <span class="claim-status">{{status[finding.status]}}</span>
            <h3>{{plan?.questions.find(q=>q.id===finding.questionId)?.question}}</h3>
            <p class="agent-conclusion">{{finding.conclusion}}</p>
            <p v-if="finding.gap" class="agent-gap"><Icon name="Search" :size="15"/>待补充：{{finding.gap}}</p>
            <div class="agent-citations">
              <button v-for="e in finding.evidence" :key="e.id" class="agent-citation" @click="source=e"><span>{{e.id}}</span>{{e.name}} · {{e.page}}页/段<Icon name="ArrowUpRight" :size="13"/></button>
            </div>
            <p v-if="!finding.evidence.length" class="form-help">没有可引用的证据，建议补充资料后重新研读。</p>
          </article>
          <div class="agent-report-actions">
            <button class="button dark" :disabled="saved || saving" @click="save">{{saving?'正在保存…':saved?'研读报告已保存':'保存到我的笔记'}}</button>
            <button class="button secondary" @click="exportReport"><Icon name="Download" :size="15"/>导出 Markdown</button>
          </div>
          <p class="form-help">保存与导出包含问题、结论、引用片段及实际检索记录。分享前请确认资料可公开。</p>
        </section>
      </div>
    </div>
    <AppModal :open="Boolean(source)" title="研读引用原文" wide @close="source=undefined">
      <template v-if="source"><p class="form-help">{{source.id}} · {{source.name}} · {{source.page}} 页/段 · 最多展示原片段前1200字</p><blockquote class="quiz-evidence-text">{{source.quote}}</blockquote></template>
    </AppModal>
  </div>
</template>
