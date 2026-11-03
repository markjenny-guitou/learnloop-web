<script setup lang="ts">
import type {VisionImage,VisualAnchor,Comparison} from '../../shared/multimodal'
import {validateComparison} from '../../shared/multimodal'
import type {Chunk,AIConfig} from '../../shared/types'
import {requestQuiz} from '../lib/quiz-stream'
const props=defineProps<{images:VisionImage[];text:string;anchors:VisualAnchor[];sources:Chunk[];question:string;config:AIConfig}>()
const emit=defineEmits<{focus:[id:string];source:[id:string];report:[report:Comparison,createdAt:string];busy:[busy:boolean]}>()
const busy=ref(false),error=ref(''),report=ref<Comparison>(),received=ref(0)
let abort:AbortController|undefined,disposed=false
const labels={supported:'资料支持',conflict:'资料存在冲突',insufficient:'依据不足',recognition_conflict:'识别待修正'}
async function verify(){
  if(busy.value)return;busy.value=true;emit('busy',true);error.value='';abort=new AbortController()
  let used=0;const sources=props.sources.filter(s=>{if(used+s.text.length>14000)return false;used+=s.text.length;return true}).slice(0,10).map(s=>({id:s.id,documentId:s.documentId,name:'已选资料',page:s.page,text:s.text}))
  try{const raw=await requestQuiz({mode:'compare',images:props.images,confirmedText:props.text,anchors:props.anchors,sources,question:props.question},abort.signal,n=>{received.value=n},'/api/ai/multimodal');if(disposed || abort.signal.aborted)return;const result=validateComparison(raw,props.text,props.anchors,sources);report.value=result;emit('report',result,new Date().toISOString())}
  catch(err){if(!disposed)error.value=abort.signal.aborted?'已停止，未接收不完整查证结果':err instanceof Error?err.message:'图文查证失败'}finally{if(!disposed){busy.value=false;emit('busy',false)}}
}
onBeforeUnmount(()=>{disposed=true;abort?.abort();emit('busy',false)})
</script>
<template>
  <section class="multimodal-comparison"><button class="button dark" :disabled="busy || !config.configured || !config.visionModel" @click="verify"><Icon :name="busy?'LoaderCircle':'ShieldCheck'" :class="{spin:busy}" :size="16"/>{{busy?'画面与资料联合查证中…':report?'重新核验主要结论':'核验主要结论'}}</button><button v-if="busy" class="text-button" @click="abort?.abort()">停止</button><p class="form-help">本次把已确认画面、文字与检索片段一同发送给视觉模型；局部识别后仅发送裁剪画面。调用使用模型额度，结果仍是辅助判断。</p><p v-if="busy" class="form-help" role="status">{{received?'正在接收结构化图文判断':'正在连接视觉模型'}}</p><p v-if="error" class="research-error" role="alert">{{error}}</p>
    <div v-if="report" class="claim-report"><article v-for="(check,index) in report.checks" :key="index" class="research-card" :data-status="check.status"><div class="section-title"><span class="claim-status">{{labels[check.status]}}</span><span class="quiet-tag">图像 + 原文</span></div><h3>{{check.claim}}</h3><p>{{check.reason}}</p><div class="visual-links"><button v-for="id in check.regionIds" :key="id" class="text-button" @click="emit('focus',id)"><Icon name="Target" :size="13"/>定位 {{id}}</button></div><details v-if="check.evidence.length"><summary>核对资料依据</summary><div v-for="(e,i) in check.evidence" :key="i"><blockquote>{{e.quote}}</blockquote><button class="text-button" @click="emit('source',e.chunkId)">打开原文<Icon name="ArrowUpRight" :size="13"/></button></div></details><p v-if="check.status==='recognition_conflict'" class="form-help">请先回到图片确认文字或重新框选识别，再查证；这不等同于知识错误。</p></article></div>
  </section>
</template>
