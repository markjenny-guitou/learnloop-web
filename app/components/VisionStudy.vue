<script setup lang="ts">
import type {LearningStore} from '../composables/useLearning'
import type {Chunk} from '../../shared/types'
import {validateRecognition,type VisionImage,type Recognition,type ImageBox,type VisualAnchor,type Comparison} from '../../shared/multimodal'
import {prepareVisionImage,cropVisionImage} from '../lib/vision-images'
import {requestQuiz} from '../lib/quiz-stream'
import {searchMaterials} from '../lib/retrieval'
const props=defineProps<{store:LearningStore}>()
const images=ref<VisionImage[]>([]),activeId=ref(''),regions=ref<Recognition['regions']>([]),relations=ref<Recognition['relations']>([]),recognizedIds=ref<string[]>([]),crop=ref<ImageBox>(),focused=ref('')
const analyzedImages=ref<VisionImage[]>([])
const consent=ref(false),confirmed=ref(false),transcription=ref(''),observations=ref(''),uncertainty=ref(''),target=ref(''),task=ref<'overview'|'steps'|'compare'>('overview'),selected=ref<string[]>([]),sources=ref<Chunk[]>([]),source=ref<Chunk>()
const busy=ref(false),comparing=ref(false),saving=ref(false),error=ref(''),phase=ref(''),received=ref(0),revision=ref(0),analyzedAt=ref(''),analyzedModel=ref(''),scope=ref(''),comparison=ref<Comparison>(),comparedAt=ref(''),saved=ref(false)
let abort:AbortController|undefined,disposed=false,operation=0,imageCounter=0
const locked=computed(()=>busy.value||comparing.value||saving.value)
const active=computed(()=>images.value.find(i=>i.id===activeId.value))
const currentRegions=computed(()=>regions.value.filter(r=>r.imageId===activeId.value))
const checkedImages=computed(()=>analyzedImages.value)
const confirmedText=computed(()=>`${transcription.value}\n${observations.value}`.trim())
const anchors=computed<VisualAnchor[]>(()=>[...regions.value.map(r=>({id:r.id,imageId:r.imageId,label:r.text.slice(0,150)||r.description.slice(0,150),box:r.box})),...checkedImages.value.map(i=>({id:`whole-${i.id}`,imageId:i.id,label:`${i.id} 本次画面`,box:i.origin}))])
function clearCheck(){confirmed.value=false;sources.value=[];comparison.value=undefined;comparedAt.value='';saved.value=false;revision.value++}
function stop(){abort?.abort();operation++;busy.value=false;phase.value=''}
function clearRecognition(){stop();clearCheck();regions.value=[];relations.value=[];recognizedIds.value=[];analyzedImages.value=[];transcription.value='';observations.value='';uncertainty.value='';analyzedAt.value='';analyzedModel.value='';scope.value='';focused.value='';crop.value=undefined;consent.value=false}
async function addFiles(files:File[]){
  if(locked.value || !files.length)return;error.value='';if(images.value.length+files.length>3){error.value='一次研学最多3张图片，请先移除不需要的图片';return}
  const token=++operation,course=props.store.courseId.value;busy.value=true;phase.value='正在本地压缩与校验图片'
  try{const added:VisionImage[]=[];for(const file of files)added.push(await prepareVisionImage(file,`I${++imageCounter}`));if(disposed || token!==operation || course!==props.store.courseId.value)return;clearRecognition();images.value=[...images.value,...added];activeId.value=added[0]!.id}
  catch(err){if(token===operation)error.value=err instanceof Error?err.message:'图片读取失败'}finally{if(token===operation){busy.value=false;phase.value=''}}
}
function choose(event:Event){const input=event.target as HTMLInputElement;addFiles(Array.from(input.files??[]));input.value=''}
function paste(event:ClipboardEvent){const files=Array.from(event.clipboardData?.files??[]).filter(f=>f.type.startsWith('image/'));if(files.length){event.preventDefault();addFiles(files)}}
function removeImage(id:string){if(locked.value)return;clearRecognition();images.value=images.value.filter(i=>i.id!==id);activeId.value=images.value[0]?.id??''}
async function recognize(local=false){
  if(locked.value || !images.value.length || !consent.value)return
  const token=++operation,course=props.store.courseId.value;abort=new AbortController();const controller=abort;busy.value=true;error.value='';received.value=0;phase.value=local?'正在识别框选区域':'视觉模型正在联合读取图片';clearCheck()
  try{
    const input=local && active.value && crop.value?[await cropVisionImage(active.value,crop.value)]:images.value.map(i=>({...i}))
    if(controller.signal.aborted || token!==operation)return
    const raw=await requestQuiz({mode:'recognize',images:input,task:task.value,question:target.value},controller.signal,n=>{received.value=n},'/api/ai/multimodal')
    if(disposed || controller.signal.aborted || token!==operation || course!==props.store.courseId.value)return
    const result=validateRecognition(raw,input);analyzedImages.value=input
    transcription.value=result.transcription;observations.value=result.observations;uncertainty.value=result.uncertainty;regions.value=result.regions;relations.value=result.relations;recognizedIds.value=input.map(i=>i.id);analyzedAt.value=new Date().toISOString();analyzedModel.value=props.store.ai.value.visionModel??'';scope.value=local?`${active.value?.id} 框选区域`:`联合 ${input.length} 张图片`;focused.value='';crop.value=undefined
  }catch(err){if(token===operation)error.value=controller.signal.aborted?'已停止，未采用不完整识别结果':err instanceof Error?err.message:'图片识别失败'}finally{if(token===operation){busy.value=false;phase.value=''}}
}
async function findSources(){
  if(locked.value || !confirmed.value || !selected.value.length || !recognizedIds.value.length)return
  const token=++operation,course=props.store.courseId.value;abort=new AbortController();const controller=abort;busy.value=true;error.value='';phase.value='正在检索已选资料';comparison.value=undefined;saved.value=false
  try{const chunks=(await props.store.getChunks()).filter(c=>selected.value.includes(c.documentId));const report=await searchMaterials(chunks,(target.value.trim()||transcription.value||observations.value).slice(0,1000),props.store.ai.value,{signal:controller.signal,rerank:Boolean(props.store.ai.value.rerankModel)});if(disposed || token!==operation || course!==props.store.courseId.value)return;sources.value=report.results.map(r=>r.chunk);if(!sources.value.length)error.value='没有找到相关原文，请调整核对目标或补充资料'}catch(err){if(token===operation)error.value=controller.signal.aborted?'检索已停止':err instanceof Error?err.message:'检索失败'}finally{if(token===operation){busy.value=false;phase.value=''}}
}
function focus(id:string){const anchor=anchors.value.find(a=>a.id===id);if(!anchor)return;activeId.value=anchor.imageId;focused.value=id;crop.value={...anchor.box}}
function onReport(report:Comparison,time:string){comparison.value=report;comparedAt.value=time;saved.value=false}
async function save(){
  if(!comparison.value || locked.value || saved.value)return
  saving.value=true;const course=props.store.courseId.value,snapshot=comparison.value
  const lines=[`## 图文研学记录`,`识别时间：${analyzedAt.value}；查证时间：${comparedAt.value}`,`视觉模型：${analyzedModel.value}`,`识别范围：${scope.value}`,`图片：${checkedImages.value.map(i=>`${i.id} ${i.name}`).join('、')}（原图未保存）`,`\n## 本人确认的识别文字`,transcription.value,observations.value,`\n## 辅助查证`]
  for(const c of comparison.value.checks){lines.push(`\n### ${c.claim}`,`状态：${{supported:'资料支持',conflict:'资料存在冲突',insufficient:'依据不足',recognition_conflict:'识别待修正'}[c.status]}`,c.reason,`图片定位：${c.regionIds.map(id=>{const a=anchors.value.find(a=>a.id===id);return a?`${id} / ${a.imageId} / 坐标 ${Object.values(a.box).map(Math.round).join(',')}`:id}).join('；')}`);for(const e of c.evidence){const chunk=sources.value.find(s=>s.id===e.chunkId);lines.push(`> ${e.quote.replace(/\n/g,'\n> ')}`,`来源：${props.store.materials.value.find(m=>m.id===chunk?.documentId)?.name??'原资料'}，第 ${chunk?.page??'—'} 页/段`)}}
  lines.push('\n本记录为模型辅助判断，不是正式评分；定位框与语义判断均可能存在误差。')
  try{await props.store.saveNote('图文研学 · '+(target.value.trim()||checkedImages.value[0]?.name||'学习记录'),lines.join('\n\n'),[...new Set(snapshot.checks.flatMap(c=>c.evidence.map(e=>e.chunkId)))]);if(!disposed && course===props.store.courseId.value && snapshot===comparison.value)saved.value=true}catch{error.value='笔记保存失败，请检查浏览器存储后重试'}finally{saving.value=false}
}
watch([transcription,observations,target,selected],()=>clearCheck(),{deep:true,flush:'sync'})
watch(activeId,()=>{crop.value=undefined;focused.value=''},{flush:'sync'})
watch(()=>props.store.courseId.value,()=>{clearRecognition();images.value=[];activeId.value='';selected.value=[];source.value=undefined;target.value='';error.value=''})
watch(()=>props.store.currentMaterials.value.map(m=>m.id).join('|'),()=>{stop();selected.value=selected.value.filter(id=>props.store.currentMaterials.value.some(m=>m.id===id));clearCheck();source.value=undefined})
onBeforeUnmount(()=>{disposed=true;stop()})
</script>
<template>
  <div class="research-grid vision-workbench">
    <section class="panel evidence-panel vision-input"><div class="section-title"><h2><Icon name="FileText" :size="18"/>多图研学</h2><span class="quiet-tag">定位 → 确认 → 图文查证</span></div><p class="muted">最多3张课堂截图、图表或手写过程。可联合阅读、框选局部重识别；原图只保留在本页，离开后清除。</p>
      <div class="vision-drop" @dragover.prevent @drop.prevent="event=>addFiles(Array.from(event.dataTransfer?.files??[]))" @paste="paste"><label class="field-label" for="study-image">选择图片（每张最多4MB）</label><input id="study-image" class="form-input" type="file" accept="image/png,image/jpeg,image/webp" multiple :disabled="locked" @change="choose"/><p class="form-help">支持拖入图片，或聚焦此区域后粘贴截图。发送前在本地压缩，长边最多1600像素。</p><input class="vision-paste" aria-label="在此粘贴截图" placeholder="点击这里粘贴截图（Ctrl/Cmd V）" readonly :disabled="locked"/></div>
      <div v-if="images.length" class="vision-thumbnails"><div v-for="item in images" :key="item.id"><button class="vision-thumbnail" :class="{active:activeId===item.id}" :disabled="locked" :aria-label="`查看图片 ${item.id}`" :aria-pressed="activeId===item.id" @click="activeId=item.id"><img :src="item.dataUrl" alt=""/><span>{{item.id}} · {{item.name}}</span></button><button class="icon-button" :aria-label="`移除图片 ${item.id}`" :disabled="locked" @click="removeImage(item.id)"><Icon name="X" :size="14"/></button></div></div>
      <VisionCanvas v-if="active" :key="active.id" :image="active" :regions="currentRegions" :selected="focused" :crop="crop" :disabled="locked" @update:crop="crop=$event" @select="focus"/>
      <label class="field-label" for="vision-task">本次识别侧重</label><select id="vision-task" v-model="task" class="form-input" :disabled="locked"><option value="overview">整理文字与图表</option><option value="steps">阅读步骤与衔接</option><option value="compare">跨图对照与关联</option></select>
      <p v-if="!store.ai.value.visionModel" class="research-notice">尚未配置视觉模型。需在服务端配置 NUXT_AI_VISION_MODEL 并重启。</p>
      <label class="research-check"><input v-model="consent" type="checkbox" :disabled="locked"/>同意将这张图片发送至配置的模型服务进行识别<span v-if="images.length>1">（当前共{{images.length}}张）</span></label>
      <div class="vision-actions"><button class="button dark" :disabled="locked || !images.length || !consent || !store.ai.value.configured || !store.ai.value.visionModel" @click="recognize(false)">识别图片内容<Icon name="ArrowRight" :size="16"/></button><button class="button secondary" :disabled="locked || !crop || !consent || !store.ai.value.visionModel" @click="recognize(true)">重识别框选区域</button></div>
      <div v-if="busy" class="processing-banner" role="status"><Icon name="LoaderCircle" class="spin" :size="16"/>{{phase}}{{received?` · 已接收 ${received} 字符`:''}}<button class="text-button" @click="stop();error='已停止，未采用不完整结果'">停止</button></div><p v-if="error" class="research-error" role="alert">{{error}}</p>
    </section>
    <section class="panel evidence-panel vision-output"><h2>确认识别，再核对原文</h2><p class="form-help">区分识别偏差与知识问题；点击区域可回到图片，修改后需重新确认与查证。</p>
      <p v-if="analyzedAt" class="research-notice">本次范围：{{scope}}<br/>{{analyzedModel}} · {{new Date(analyzedAt).toLocaleString('zh-CN')}}<br/>{{regions.length}} 个建议区域 · {{relations.length}} 条观察关系</p>
      <div v-if="regions.length" class="vision-region-list"><button v-for="r in regions" :key="r.id" class="research-result" :class="{'is-focused':focused===r.id}" :disabled="locked" @click="focus(r.id)"><strong>{{r.id}} · {{r.imageId}} · {{r.uncertain?'待确认区域':'建议定位'}}</strong><span>{{r.text||r.description}}</span></button></div><p v-else-if="analyzedAt" class="form-help">模型未返回区域定位，可手动框选局部后重新识别；不据此声称已覆盖整图。</p>
      <details v-if="relations.length" class="vision-relations"><summary>查看跨区域与跨图关系</summary><div v-for="(relation,index) in relations" :key="index"><button class="text-button" @click="focus(relation.from)">{{relation.from}}</button> → <button class="text-button" @click="focus(relation.to)">{{relation.to}}</button><p>{{relation.description}}</p></div></details>
      <label class="field-label" for="image-transcription">文字与步骤转写</label><textarea id="image-transcription" v-model="transcription" class="form-input" rows="6" maxlength="8000" :disabled="locked"/>
      <label class="field-label" for="image-observations">图表与视觉关系</label><textarea id="image-observations" v-model="observations" class="form-input" rows="3" maxlength="3000" :disabled="locked"/>
      <p v-if="uncertainty" class="research-notice">识别不确定项：{{uncertainty}}</p>
      <label class="field-label" for="image-target">核对目标（选填）</label><input id="image-target" v-model="target" class="form-input" maxlength="300" :disabled="locked" placeholder="输入希望在资料中查证的内容"/>
      <label class="field-label" for="image-materials">限定资料范围</label><select id="image-materials" v-model="selected" multiple class="form-input lab-sources" :disabled="locked"><option v-for="m in store.currentMaterials.value" :key="m.id" :value="m.id">{{m.name}}</option></select>
      <label class="research-check"><input v-model="confirmed" type="checkbox" :disabled="locked || !confirmedText.trim() || !recognizedIds.length"/>我已核对识别结果，并确认所选资料可发送给模型用于查证</label><button class="button secondary" :disabled="locked || !confirmed || !selected.length" @click="findSources">检索核对依据</button>
      <template v-if="sources.length"><p class="form-help">已检索 {{sources.length}} 个片段。图文查证将同时观察本轮确认画面与资料，不只核验转写文字。</p><MultimodalComparison :key="revision" :images="checkedImages" :text="confirmedText" :anchors="anchors" :sources="sources" :question="target" :config="store.ai.value" @focus="focus" @source="id=>source=sources.find(s=>s.id===id)" @report="onReport" @busy="comparing=$event"/></template>
      <button v-if="comparison" class="button secondary" :disabled="locked || saved" @click="save"><Icon name="StickyNote" :size="15"/>{{saved?'研学记录已保存':'保存研学记录到笔记'}}</button><p v-if="comparison" class="form-help">仅保存确认文字、定位坐标、辅助结论与引文；不保存原图，不自动生成成绩或修改学习计划。</p>
    </section>
    <AppModal :open="Boolean(source)" title="图片查证原文" wide @close="source=undefined"><p v-if="source" class="quiz-evidence-text">{{source.text}}</p></AppModal>
  </div>
</template>
