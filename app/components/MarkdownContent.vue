<script setup lang="ts">
import { marked } from 'marked'
import DOMPurify from 'dompurify'
const props = defineProps<{ text: string; sourceIds?: string[] }>()
const emit = defineEmits<{ source: [id: string] }>()
const html = computed(() => {
  const text = props.text.replace(/\[\[([^\]]+)\]\]/g, (_, id: string) => props.sourceIds?.includes(id) ? `[来源](#source-${id})` : '[无效来源]')
  return DOMPurify.sanitize(marked.parse(text, { async: false }) as string, { FORBID_TAGS: ['img', 'video', 'iframe', 'style', 'form', 'input'] })
})
function onClick(event: MouseEvent) {
  const link = (event.target as HTMLElement).closest('a')
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute('href') ?? ''
  if (href.startsWith('#source-')) emit('source', href.slice(8))
}
</script>
<template><div class="markdown-content" @click="onClick" v-html="html" /></template>
