<script setup lang="ts">
import type { LearningStore } from '../composables/useLearning'
import type { Chunk } from '../../shared/types'
import { visionModelSchema } from '../../shared/investigation'
import { requestQuiz } from '../lib/quiz-stream'
import { searchMaterials } from '../lib/retrieval'
const props=defineProps<{store:LearningStore}>()
const image=ref(''),preview=ref(''),consent=ref(false),confirmed=ref(false),transcription=ref(''),observations=ref(''),uncertainty=ref(''),target=ref(''),busy=ref(false),error=ref(''),phase=ref(''),sources=ref<Chunk[]>([]),selected=ref<string[]>([]),source=ref<Chunk>()
let abort:AbortController|undefined,disposed=false,revision=0
async function choose(event:Event){
  const file=(event.target as HTMLInputElement).files?.[0];if(!file)return
  error.value='';if(!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size>4*1024*1024){error.value='请上传 4MB 以内的 PNG、JPEG 或 WebP 图片';return}
  abort?.abort();if(preview.value)URL.revokeObjectURL(preview.value)
  image.value='';preview.value='';transcription.value='';observations.value='';uncertainty.value='';sources.value=[];confirmed.value=false;consent.value=false
  await nextTick();const token=++revision
  const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('图片读取失败'));reader.readAsDataURL(file)}).catch(()=>{error.value='图片读取失败';return ''})
  if(disposed || token!==revision)return;image.value=data;if(data)preview.value=URL.createObjectURL(file)
}
async function recognize(){
  if(busy.value || !image.value || !consent.value)return;busy.value=true;error.value='';phase.value='视觉模型正在读取文字、步骤和图表关系';abort=new AbortController();const token=revision
  try{const raw=await requestQuiz({mode:'vision',image:image.value},abort.signal,()=>{},'/api/ai/investigate');if(disposed || token!==revision)return;const result=visionModelSchema.parse(raw);transcription.value=result.transcription;observations.value=result.observations;uncertainty.value=result.uncertainty}
  catch(err){if(!abort.signal.aborted)error.value=err instanceof Error?err.message:'图片识别失败'}finally{busy.value=false;phase.value=''}
}
async function findSources(){
  if(busy.value || !confirmed.value || !selected.value.length)return;busy.value=true;error.value='';abort=new AbortController();phase.value='检索已选资料';const token=revision
  try{const chunks=(await props.store.getChunks()).filter(c=>selected.value.includes(c.documentId));const report=await searchMaterials(chunks,(target.value.trim()||transcription.value).slice(0,1000),props.store.ai.value,{signal:abort.signal,rerank:Boolean(props.store.ai.value.rerankModel)});if(disposed || token!==revision)return;sources.value=report.results.map(r=>r.chunk);if(!sources.value.length)error.value='没有找到相关原文，请调整核对目标或补充资料'}catch(err){if(!abort.signal.aborted)error.value=err instanceof Error?err.message:'检索失败'}finally{busy.value=false;phase.value=''}
}
watch([transcription,observations,target,selected],()=>{confirmed.value=false;sources.value=[];revision++},{deep:true})
watch(()=>props.store.courseId.value,()=>{revision++;abort?.abort();selected.value=[];sources.value=[];image.value='';transcription.value='';observations.value='';confirmed.value=false;consent.value=false;source.value=undefined;if(preview.value)URL.revokeObjectURL(preview.value);preview.value=''})
watch(()=>props.store.materials.value.map(m=>m.id).join('|'),()=>{selected.value=selected.value.filter(id=>props.store.materials.value.some(m=>m.id===id));confirmed.value=false;sources.value=[];revision++;abort?.abort()})
onBeforeUnmount(()=>{disposed=true;abort?.abort();if(preview.value)URL.revokeObjectURL(preview.value)})
</script>
<template>
  <div class="research-grid">
    <section class="panel evidence-panel"><div class="section-title"><h2><Icon name="FileText" :size="18"/>图片研学</h2><span class="quiet-tag">图片 → 确认 → 查证</span></div><p class="muted">上传课堂截图、图表或手写过程，先确认识别内容，再对照个人资料核验主要结论。图片仅保留在本页，刷新即清除。</p>
      <label class="field-label" for="study-image">选择图片</label><input id="study-image" class="form-input" type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy" @change="choose"/>
      <img v-if="preview" class="study-image" :src="preview" alt="本次待分析的学习图片"/>
      <p v-if="!store.ai.value.visionModel" class="research-notice">尚未配置视觉模型。在服务端设置 NUXT_AI_VISION_MODEL 并重启后可使用；模型须支持图片输入。</p>
      <label class="research-check"><input v-model="consent" type="checkbox" :disabled="busy"/>同意将这张图片发送至配置的模型服务进行识别</label>
      <button class="button dark" :disabled="busy || !image || !consent || !store.ai.value.configured || !store.ai.value.visionModel" @click="recognize">识别图片内容<Icon name="ArrowRight" :size="16"/></button>
      <div v-if="busy" class="processing-banner" role="status"><Icon name="LoaderCircle" class="spin" :size="16"/>{{phase}}<button class="text-button" @click="abort?.abort()">停止</button></div><p v-if="error" class="research-error" role="alert">{{error}}</p>
    </section>
    <section class="panel evidence-panel"><h2>确认识别，再核对原文</h2><p class="form-help">识别错误与解答错误需要分开处理。请修正公式、符号或步骤；看不清时应重新上传清晰图片。</p>
      <label class="field-label" for="image-transcription">文字与步骤转写</label><textarea id="image-transcription" v-model="transcription" class="form-input" rows="7" maxlength="8000" :disabled="busy"/>
      <label class="field-label" for="image-observations">图表与视觉关系</label><textarea id="image-observations" v-model="observations" class="form-input" rows="3" maxlength="3000" :disabled="busy"/>
      <p v-if="uncertainty" class="research-notice">识别不确定项：{{uncertainty}}</p>
      <label class="field-label" for="image-target">核对目标（选填）</label><input id="image-target" v-model="target" class="form-input" maxlength="300" :disabled="busy" placeholder="输入希望在资料中查证的内容"/>
      <label class="field-label" for="image-materials">限定资料范围</label><select id="image-materials" v-model="selected" multiple class="form-input lab-sources" :disabled="busy"><option v-for="m in store.materials.value" :key="m.id" :value="m.id">{{m.name}}</option></select>
      <label class="research-check"><input v-model="confirmed" type="checkbox" :disabled="busy || !transcription.trim()"/>我已核对识别结果，并确认所选资料可发送给模型用于查证</label><button class="button secondary" :disabled="busy || !confirmed || !selected.length" @click="findSources">检索核对依据</button>
      <template v-if="sources.length"><p class="form-help">已检索 {{sources.length}} 个片段。下方核验会使用模型额度，结果为辅助判断。</p><AnswerEvidence :key="revision" :answer="`${transcription}\n${observations}`" :sources="sources" :config="store.ai.value" @source="id=>source=sources.find(s=>s.id===id)"/></template>
    </section>
    <AppModal :open="Boolean(source)" title="图片查证原文" wide @close="source=undefined"><p v-if="source" class="quiz-evidence-text">{{source.text}}</p></AppModal>
  </div>
</template>
