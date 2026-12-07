<script setup lang="ts">
import type { LearningStore } from '../composables/useLearning'
import type { Chunk } from '../../shared/types'
import type { RetrievalCase } from '../../shared/evaluation'
import type { SearchReport } from '../../shared/retrieval'
import { retrievalMetrics } from '../../shared/retrieval'
import { searchMaterials } from '../lib/retrieval'
import { db } from '../lib/database'
import { uid } from '../../shared/learning'
const props=defineProps<{store:LearningStore}>()
const query=ref(''),expected=ref<string[]>([]),cases=ref<RetrievalCase[]>([]),chunks=ref<Chunk[]>([]),busy=ref(false),phase=ref(''),error=ref(''),preview=ref<SearchReport>(),source=ref<Chunk>()
let abort:AbortController|undefined,disposed=false,version=0
const signature=computed(()=>chunks.value.map(c=>`${c.id}:${c.embeddingModel??''}:${c.vector?.join(',')??''}:${c.text}`).join('|'))
const corpusSignature=computed(()=>{let hash=2166136261;for(const c of signature.value)hash=Math.imul(hash^c.charCodeAt(0),16777619);return `${chunks.value.length}:${hash>>>0}`})
const names=computed(()=>Object.fromEntries(props.store.materials.value.map(m=>[m.id,m.name])))
const stale=(item:RetrievalCase)=>item.expectedIds.some(id=>!chunks.value.some(c=>c.id===id)) || item.run?.corpusSignature!==corpusSignature.value
async function load(){const token=++version,id=props.store.courseId.value;const [c,e]=await Promise.all([props.store.getChunks(true),db.evaluations.where('courseId').equals(id).toArray()]);if(!disposed && token===version){chunks.value=c;cases.value=e.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))}}
async function previewSearch(){if(busy.value || !query.value.trim())return;busy.value=true;error.value='';abort=new AbortController();try{preview.value=await searchMaterials(chunks.value,query.value,props.store.ai.value,{signal:abort.signal,limit:10,rerank:Boolean(props.store.ai.value.rerankModel)})}catch(err){error.value=err instanceof Error?err.message:'检索失败'}finally{busy.value=false}}
async function saveCase(){
  if(busy.value || !query.value.trim() || !expected.value.length)return
  const ids=expected.value.filter(id=>chunks.value.some(c=>c.id===id));if(!ids.length)return
  await db.evaluations.add({id:uid(),courseId:props.store.courseId.value,query:query.value.trim(),expectedIds:ids,createdAt:new Date().toISOString()});expected.value=[];await load()
}
async function runAll(){
  if(busy.value)return;busy.value=true;error.value='';abort=new AbortController();const courseId=props.store.courseId.value,snapshot=corpusSignature.value
  try{
    for(const item of cases.value.slice(0,20)){
      if(abort.signal.aborted || courseId!==props.store.courseId.value)break
      if(item.expectedIds.some(id=>!chunks.value.some(c=>c.id===id)))continue
      const rows:NonNullable<RetrievalCase['run']>['rows']=[]
      for(const mode of ['lexical','hybrid',...(props.store.ai.value.rerankModel?['rerank']:[])] as const){
        phase.value=`${item.query.slice(0,30)} · ${mode==='lexical'?'BM25':mode==='hybrid'?'融合检索':'融合 + 重排序'}`
        const report=await searchMaterials(chunks.value,item.query,props.store.ai.value,{signal:abort.signal,mode:mode==='lexical'?'lexical':'hybrid',rerank:mode==='rerank',limit:5})
        rows.push({name:mode,report,...retrievalMetrics(report.results.map(r=>r.chunk.id),item.expectedIds),...(mode==='rerank' && !report.reranked?{error:'重排序未成功，此行不代表重排序效果'}:{})})
      }
      if(abort.signal.aborted || courseId!==props.store.courseId.value || snapshot!==corpusSignature.value)throw new Error('资料范围已变化，未保存本次结果')
      await db.evaluations.update(item.id,{run:{createdAt:new Date().toISOString(),corpusSignature:snapshot,rows}})
    }
  }catch(err){error.value=abort.signal.aborted?'已停止，已完成案例保留；当前未完成案例未写入':err instanceof Error?err.message:'评估失败'}finally{busy.value=false;phase.value='';await load()}
}
function exportReport(){const payload=cases.value.map(item=>({...item,run:item.run?{...item.run,rows:item.run.rows.map(row=>({...row,report:{...row.report,results:row.report.results.map(({chunk,...scores})=>({...scores,chunkId:chunk.id,documentId:chunk.documentId,page:chunk.page}))}}))}:undefined}));const url=URL.createObjectURL(new Blob([JSON.stringify({exportedAt:new Date().toISOString(),note:'人工标注、小样本本地测量，非学习效果评估',cases:payload},null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='LearnLoop-检索评估.json';a.click();URL.revokeObjectURL(url)}
async function removeCase(id:string){await db.evaluations.delete(id);await load()}
watch(()=>props.store.courseId.value,()=>{abort?.abort();query.value='';expected.value=[];preview.value=undefined;source.value=undefined;load()})
watch(()=>props.store.materials.value.map(m=>`${m.id}:${m.indexed}`).join('|'),load)
onMounted(load);onBeforeUnmount(()=>{disposed=true;abort?.abort()})
</script>
<template>
  <div class="research-grid">
    <section class="panel evidence-panel"><div class="section-title"><h2><Icon name="Search" :size="18"/>先标注，再比较</h2><span class="quiet-tag">当前空间</span></div><p class="muted">手动输入测试问题并选择相关原文。没有预置案例和虚构得分。云端向量化、重排序会发送问题与候选片段并使用额度。</p>
      <label class="field-label" for="lab-query">测试问题</label><textarea id="lab-query" v-model="query" class="form-input" rows="3" maxlength="1000" :disabled="busy" placeholder="输入需要验证检索效果的问题"/>
      <button class="button secondary" :disabled="busy || !query.trim() || !chunks.length" @click="previewSearch">预览检索结果</button>
      <label class="field-label" for="lab-expected">人工标注相关片段（可多选）</label><select id="lab-expected" v-model="expected" class="form-input lab-sources" multiple :disabled="busy"><option v-for="chunk in chunks" :key="chunk.id" :value="chunk.id">{{names[chunk.documentId]}} · {{chunk.page}}页/段 · {{chunk.heading||chunk.text.slice(0,55)}}</option></select>
      <p class="form-help">按 Ctrl/Cmd 可多选。可以从全部片段标注，避免只把当前检索结果当作正确答案。</p><button class="button dark" :disabled="busy || !query.trim() || !expected.length" @click="saveCase">保存评估案例</button>
      <p v-if="!chunks.length" class="research-notice">请先到资料库上传自己的资料。</p>
    </section>
    <section class="panel evidence-panel"><div class="section-title"><h2>检索过程</h2><span class="quiet-tag">分值不等于置信度</span></div><p v-if="!preview" class="small-empty">预览后查看词法、向量召回位置和原文。</p><template v-else><p class="form-help">{{preview.elapsedMs}}ms · 当前同模型向量 {{preview.indexed}}/{{preview.total}} · {{preview.reranked?'已重排序':'融合/关键词排序'}}</p><p v-for="note in preview.notes" :key="note" class="research-notice">{{note}}</p><button v-for="(row,index) in preview.results" :key="row.chunk.id" class="research-result" @click="source=row.chunk"><strong>{{index+1}} · {{names[row.chunk.documentId]}}</strong><span>{{row.chunk.text.slice(0,160)}}</span><small>词法 #{{row.lexicalRank??'—'}} / 向量 #{{row.semanticRank??'—'}}{{row.rerankScore!==undefined?` / 重排 ${row.rerankScore.toFixed(3)}`:''}}</small></button></template></section>
    <section class="panel evidence-panel research-wide"><div class="section-title"><h2>检索评估记录 · {{cases.length}}</h2><div><button class="button secondary" :disabled="busy || !cases.length" @click="exportReport">导出报告</button><button class="button dark" :disabled="busy || !cases.length" @click="runAll">运行对比</button></div></div><p class="form-help">前5条：Hit 为是否命中，Recall 为标注片段召回比例，MRR 为首个相关片段倒数排名。耗时为本次端到端实测，包含网络；小样本不代表全面质量。每次最多20个案例。</p>
      <div v-if="busy" class="processing-banner" role="status"><Icon name="LoaderCircle" class="spin" :size="16"/>{{phase||'正在检索'}}<button class="text-button" @click="abort?.abort()">停止</button></div><p v-if="error" role="alert" class="research-error">{{error}}</p>
      <article v-for="item in cases" :key="item.id" class="research-card"><div class="section-title"><strong>{{item.query}}</strong><button class="icon-button" :disabled="busy" aria-label="删除评估案例" @click="removeCase(item.id)"><Icon name="Trash2" :size="15"/></button></div><p v-if="item.run && stale(item)" class="research-error">资料或索引已变化，旧结果仅供历史参考，请重新运行。</p><div v-if="item.run" class="research-table-wrap"><table class="research-table"><thead><tr><th>策略</th><th>Hit@5</th><th>Recall@5</th><th>MRR@5</th><th>耗时</th><th>实际状态</th></tr></thead><tbody><tr v-for="row in item.run.rows" :key="row.name"><td>{{row.name}}</td><td>{{row.hit}}</td><td>{{row.recall.toFixed(2)}}</td><td>{{row.reciprocalRank.toFixed(2)}}</td><td>{{row.report.elapsedMs}}ms</td><td>{{row.error||row.report.notes.join('；')||'完成'}}</td></tr></tbody></table></div><p v-else class="form-help">尚未运行 · 人工标注 {{item.expectedIds.length}} 个相关片段</p></article>
    </section>
    <AppModal :open="Boolean(source)" title="评估原文片段" wide @close="source=undefined"><template v-if="source"><p class="form-help">{{names[source.documentId]}} · {{source.page}} 页/段</p><p class="quiz-evidence-text">{{source.text}}</p></template></AppModal>
  </div>
</template>
