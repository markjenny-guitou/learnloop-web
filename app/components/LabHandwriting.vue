<script setup lang="ts">
import { prepareVisionImage } from '../lib/vision-images'
import { requestQuiz } from '../lib/quiz-stream'
import { validateRecognition, type Recognition, type VisionImage } from '../../shared/multimodal'
import { compareHandwriting, labCheckpoints } from '../../shared/lab-evidence'
import type { HandwrittenStep } from '../../shared/lab-observation'
import type { LabConfig } from '../../shared/practice-lab'

const props = defineProps<{ config: LabConfig; saved?: HandwrittenStep[]; configured: boolean; disabled: boolean }>()
const emit = defineEmits<{ save: [rows: HandwrittenStep[]]; replay: [state: 'before' | 'after'] }>()
const image = shallowRef<VisionImage>()
const recognition = shallowRef<Recognition>()
const consent = ref(false)
const processing = ref(false)
const error = ref('')
const selected = ref('')
const rows = ref<Partial<HandwrittenStep>[]>([])
const checkpoints = computed(() => labCheckpoints(props.config))
const comparison = computed(() => props.saved ? compareHandwriting(props.config, props.saved) : [])
const firstDifference = computed(() => comparison.value.find(row => row.status === 'difference'))
function formatValue(key: HandwrittenStep['key'], value: number) {
  if (key === 'allowed') return value ? '允许操作' : '操作受阻'
  if (key === 'comparison') return value < 0 ? '目标值较小' : value > 0 ? '目标值较大' : '相等'
  return value
}
let controller: AbortController | undefined
let selection = 0
let alive = true

async function load(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const revision = ++selection
  controller?.abort()
  image.value = undefined
  recognition.value = undefined
  rows.value = []
  consent.value = false
  selected.value = ''
  error.value = ''
  try {
    const prepared = await prepareVisionImage(file, 'I1')
    if (alive && revision === selection) image.value = prepared
  } catch (cause) {
    if (alive && revision === selection) error.value = cause instanceof Error ? cause.message : '无法打开图片。'
  }
}

async function recognize() {
  const current = image.value
  if (!current || !consent.value || !props.configured || processing.value || props.disabled) return
  const operation = new AbortController()
  controller = operation
  processing.value = true
  error.value = ''
  recognition.value = undefined
  rows.value = []
  selected.value = ''
  try {
    const output = await requestQuiz({
      mode: 'recognize', images: [current], task: 'steps',
      question: '逐行转写图中手写解题过程，标出步骤区域和不清楚的数字。忠实转录手写内容，不改正答案，不补全缺失步骤。'
    }, operation.signal, () => {}, '/api/ai/multimodal')
    if (!alive || operation.signal.aborted || current !== image.value) return
    recognition.value = validateRecognition(output, [current])
    rows.value = checkpoints.value.map(point => ({ key: point.key }))
  } catch (cause) {
    if (alive && !operation.signal.aborted) error.value = cause instanceof Error ? cause.message : '手写识别失败。'
  } finally {
    processing.value = false
    controller = undefined
  }
}

function save() {
  if (!rows.value.length || processing.value || props.disabled) return
  error.value = ''
  try {
    const supplied = rows.value.filter(row => row.transcription?.trim() || typeof row.value === 'number')
    const compared = compareHandwriting(props.config, supplied)
    emit('save', compared.flatMap(point => point.row ? [point.row] : []))
  } catch {
    error.value = '请至少确认一项。已填写的步骤需要转写文字和对应的整数。'
  }
}
onBeforeUnmount(() => { alive = false; controller?.abort() })
</script>

<template>
  <div class="lab-handwriting">
    <p v-if="error" class="agent-error" role="alert">{{ error }}</p>
    <label>选择手写步骤照片 <input type="file" accept="image/png,image/jpeg,image/webp" :disabled="processing || disabled" @change="load"></label>
    <p v-if="!configured">识别需要配置视觉模型。已保存的核对记录仍可查看。</p>
    <div v-if="image" class="lab-handwriting-input">
      <div class="lab-handwriting-frame">
        <img :src="image.dataUrl" :alt="image.name">
        <button v-for="region in recognition?.regions" :key="region.id" type="button" class="vision-region"
          :class="{ selected: selected === region.id }" :aria-pressed="selected === region.id" :aria-label="`查看识别片段 ${region.id}`"
          :style="{ left: region.box.x / 10 + '%', top: region.box.y / 10 + '%', width: region.box.w / 10 + '%', height: region.box.h / 10 + '%' }"
          @click="selected = region.id"><span>{{ region.id }}</span></button>
      </div>
      <p v-if="selected" class="lab-quote">{{ recognition?.regions.find(region => region.id === selected)?.text }}</p>
      <label class="lab-consent"><input v-model="consent" type="checkbox" :disabled="processing || disabled"> 同意发送这张照片给视觉模型</label>
      <button type="button" class="button secondary" :disabled="!configured || !consent || processing || disabled" @click="recognize">识别手写过程</button>
      <button v-if="!rows.length" type="button" class="button secondary" :disabled="processing || disabled" @click="rows = checkpoints.map(point => ({ key: point.key }))">手动转写</button>
      <div v-if="processing" role="status">正在转写手写过程 <button type="button" class="text-button" @click="controller?.abort()">停止</button></div>
    </div>
    <form v-if="rows.length" class="lab-predict" @submit.prevent="save">
      <h3>核对转写</h3>
      <p v-if="recognition?.transcription" class="lab-quote">{{ recognition.transcription }}</p>
      <p v-if="recognition?.uncertainty">待确认：{{ recognition.uncertainty }}</p>
      <p>填写草稿中确实出现的步骤。没有写到的步骤留空。</p>
      <fieldset v-for="(row, index) in rows" :key="row.key" :disabled="disabled || processing">
        <legend>{{ checkpoints[index]?.label }}</legend>
        <label>草稿原句 <input v-model="row.transcription" type="text" class="form-input" maxlength="280"></label>
        <button v-if="selected" type="button" class="text-button lab-copy-region" @click="row.transcription = recognition?.regions.find(region => region.id === selected)?.text.slice(0, 280)">使用所选片段</button>
        <label v-if="row.key === 'allowed' || row.key === 'comparison'">草稿结论
          <select class="form-input" v-model="row.value">
            <option :value="undefined">未记录</option>
            <option v-if="row.key === 'comparison'" :value="-1">目标值较小</option>
            <option :value="0">{{ row.key === 'allowed' ? '操作受阻' : '相等' }}</option>
            <option :value="1">{{ row.key === 'allowed' ? '允许操作' : '目标值较大' }}</option>
          </select>
        </label>
        <label v-else>草稿数值 <input v-model.number="row.value" type="number" class="form-input" min="-1" max="16" step="1"></label>
      </fieldset>
      <p class="form-help">保存确认后的文字与数值。照片仅在当前页面预览。</p>
      <button class="button dark" type="submit" :disabled="disabled || processing">确认转写并逐步核对</button>
    </form>
    <div v-if="comparison.length" class="lab-comparison">
      <h3>手写过程与程序对照</h3>
      <p role="status">{{ firstDifference ? `首个差异出现在「${firstDifference.label}」。` : '已填写的步骤与程序结果一致。' }}</p>
      <ol>
        <li v-for="point in comparison" :key="point.key">
          <strong>{{ point.label }}</strong>
          <span>{{ point.status === 'missing' ? '草稿未记录' : point.status === 'match' ? '一致' : '有差异' }}</span>
          <p v-if="point.row" class="lab-quote">{{ point.row.transcription }}</p>
          <p v-if="point.row">确认值 {{ formatValue(point.key, point.row.value) }}</p>
          <p>程序结果 {{ formatValue(point.key, point.value) }}</p>
          <button type="button" class="text-button" @click="emit('replay', ['length', 'allowed', 'mid', 'comparison'].includes(point.key) ? 'before' : 'after')">查看对应状态</button>
        </li>
      </ol>
      <button class="button secondary" type="button" :disabled="disabled" @click="emit('save', [])">移除手写核对记录</button>
    </div>
  </div>
</template>
