<script setup lang="ts">
import type { Question, Review } from '../../shared/quiz'

const props = defineProps<{ question: Question; answer: string; review?: Review; createdAt: string; disputed: boolean; disabled: boolean }>()
defineEmits<{ dispute: [] }>()
const verdictName = computed(() => ({ correct: '核对一致', partial: '部分符合', incorrect: '需要再回顾', ungraded: '未评价' }[props.review?.verdict ?? 'ungraded']))
const referenceTime = computed(() => new Date(props.createdAt).toLocaleString('zh-CN'))
function displayAnswer(value: string) {
  if (!value.trim()) return '未作答'
  if (props.question.kind !== 'single') return value
  const option = props.question.options[value.charCodeAt(0) - 65]
  return option === undefined ? value : `${value} · ${option}`
}
</script>

<template>
  <section class="quiz-explanation quiz-assessment" :class="{ 'assessment-incorrect': review?.verdict === 'incorrect' }">
    <div class="section-title"><h3>{{ verdictName }}</h3><span class="quiet-tag">{{ review?.method === 'model' ? '模型辅助点评' : question.kind === 'single' ? '按固定参考选项核对' : '等待模型点评' }}</span></div>
    <div class="quiz-answer-comparison">
      <div class="quiz-your-answer"><h4>你的作答</h4><MarkdownContent :text="displayAnswer(answer)" /></div>
      <div class="quiz-fixed-reference"><h4>固定参考答案 <span>生成时已保存</span></h4><MarkdownContent :text="displayAnswer(question.answer)" /><small>保存于 {{ referenceTime }}，作答和点评不会改写此答案。</small></div>
    </div>
    <div class="quiz-grading-record">
      <h4>判定依据</h4>
      <template v-if="question.kind === 'single'">
        <p>本题将你的选项编号与生成时保存的参考编号直接比较。</p>
        <div class="quiz-choice-comparison"><span>你的选择 <strong>{{ answer || '未作答' }}</strong></span><Icon name="ArrowRight" :size="15" /><span>参考选项 <strong>{{ question.answer }}</strong></span><b>{{ !answer.trim() ? '未作答，不判错' : answer === question.answer ? '编号一致' : '编号不同' }}</b></div>
      </template>
      <p v-else>本次将题干、固定参考答案、原文依据与你的作答提交给模型辅助核对。下方展示点评结论和差异说明，不代表正式评分。</p>
      <div class="quiz-feedback"><strong>本次判定说明</strong><MarkdownContent :text="review?.feedback || '本题尚未完成点评。'" /></div>
      <details v-if="review?.method === 'model' && review.evidence.length" class="quiz-review-evidence"><summary>查看本次点评引用的原文</summary><blockquote v-for="(item,index) in review.evidence" :key="`${item.chunkId}-${index}`">{{ item.quote }}</blockquote></details>
    </div>
    <details open class="quiz-reference-explanation"><summary>查看生成时保存的解析与原文</summary><MarkdownContent :text="question.explanation" /><blockquote v-for="(item,index) in question.evidence" :key="`${item.chunkId}-${index}`">{{ item.quote }}</blockquote></details>
    <p class="quiz-reference-boundary">固定参考答案也可能存在错误。如果判定与原文不一致，可以标记异议并核查。</p>
    <button class="text-button" :disabled="disabled" @click="$emit('dispute')"><Icon name="AlertCircle" :size="14" />{{ disputed ? '已标记异议 · 点击取消' : '对题目或反馈有异议' }}</button>
    <p v-if="disputed" class="quiz-dispute-note">本题将排除在薄弱项建议之外；请对照原文核查。</p>
  </section>
</template>

<style scoped>

.quiz-assessment.assessment-incorrect{border-color:#e8cbbb}
.quiz-answer-comparison{display:grid;grid-template-columns:1fr 1fr;gap:13px;margin:18px 0}
.quiz-answer-comparison>div{min-width:0;border:1px solid #e5e5e5;background:#ffffff;border-radius:8px;padding:15px}
.quiz-answer-comparison h4,.quiz-grading-record h4{margin:0 0 12px;font-size:14px;color:#262626}
.quiz-answer-comparison h4>span{display:inline-block;margin-left:7px;font-size:12px;font-weight:400;color:#6b6b6b}
.quiz-answer-comparison :deep(.markdown-content){font-size:14px;line-height:1.9;overflow-wrap:anywhere}
.quiz-fixed-reference>small{display:block;margin-top:13px;font-size:12px;line-height:1.8;color:#6b6b6b}
.quiz-grading-record{padding:16px;background:#ffffff;border:1px solid #e5e5e5;border-radius:8px;margin:16px 0}
.quiz-grading-record>p,.quiz-reference-boundary{font-size:14px;line-height:1.9;color:#262626}
.quiz-choice-comparison{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin-top:13px;font-size:14px;color:#262626}
.quiz-choice-comparison strong{margin-left:6px;font-size:14px;color:#262626}
.quiz-choice-comparison>b{font-weight:500;color:#262626;border:1px solid #e5e5e5;border-radius:5px;padding:4px 7px}
.quiz-feedback{margin-top:15px;padding-top:14px;border-top:1px solid #e5e5e5}
.quiz-feedback>strong{display:block;margin-bottom:9px;font-size:14px;color:#262626}
.quiz-feedback :deep(.markdown-content),.quiz-reference-explanation :deep(.markdown-content){font-size:14px;line-height:1.9}
.quiz-assessment>.quiz-reference-boundary{font-size:12px;margin:14px 0}
.quiz-assessment details.quiz-review-evidence{margin-bottom:0}
.quiz-reference-explanation{margin-top:18px}
@media(max-width:650px){.quiz-answer-comparison{grid-template-columns:1fr}
.quiz-answer-comparison>div,.quiz-grading-record{padding:13px}
.quiz-answer-comparison h4{font-size:14px}}

</style>
