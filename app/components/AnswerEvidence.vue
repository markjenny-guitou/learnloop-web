<script setup lang="ts">
import type { Chunk, AIConfig } from '../../shared/types'
import { validateClaimReport, type ClaimReport } from '../../shared/investigation'
import { requestQuiz } from '../lib/quiz-stream'
const props=defineProps<{answer:string;sources:Chunk[];config:AIConfig}>()
defineEmits<{source:[id:string]}>()
const busy=ref(false),error=ref(''),report=ref<ClaimReport>(),received=ref(0)
let abort:AbortController|undefined
async function verify(){
  if(busy.value)return;busy.value=true;error.value='';abort=new AbortController()
  let used=0
  const sources=props.sources.slice(0,10).filter(s=>{if(used+s.text.length>14000)return false;used+=s.text.length;return true}).map(s=>({id:s.id,documentId:s.documentId,name:'回答引用资料',page:s.page,text:s.text}))
  try{const raw=await requestQuiz({mode:'verify',answer:props.answer,sources},abort.signal,n=>{received.value=n},'/api/ai/investigate');report.value=validateClaimReport(raw,props.answer,sources)}
  catch(err){if(!abort.signal.aborted)error.value=err instanceof Error?err.message:'核验失败'}finally{busy.value=false}
}
onBeforeUnmount(()=>abort?.abort())
const status=(value:string)=>({supported:'资料支持',conflict:'存在冲突',insufficient:'依据不足'}[value]??value)
</script>
<template>
  <section class="answer-evidence">
    <button class="text-button" :disabled="busy || !config.configured || !sources.length" @click="verify"><Icon :name="busy?'LoaderCircle':'ShieldCheck'" :class="{spin:busy}" :size="14"/>{{busy?'正在核验主要结论…':report?'重新核验主要结论':'核验主要结论'}}</button>
    <button v-if="busy" class="text-button" @click="abort?.abort()">停止</button>
    <p v-if="busy" class="form-help" role="status">{{received?'正在接收结构化核验结果':'正在对照来源'}}，这会使用模型额度。</p>
    <p v-if="error" class="research-error" role="alert">{{error}}</p>
    <div v-if="report" class="claim-report"><p class="form-help">模型只核验选取的主要结论，未覆盖全文，不保证判断正确。原回答保留，请结合原文阅读。</p>
      <details v-for="(claim,index) in report.claims" :key="index" class="research-card" :data-status="claim.status"><summary><span class="claim-status">{{status(claim.status)}}</span> {{claim.claim}}</summary><p>{{claim.reason}}</p><div v-for="(e,i) in claim.evidence" :key="i"><blockquote>{{e.quote}}</blockquote><button class="text-button" @click="$emit('source',e.chunkId)">定位原文 <Icon name="ArrowUpRight" :size="13"/></button></div></details>
    </div>
  </section>
</template>
