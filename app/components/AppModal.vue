<script setup lang="ts">
const props = defineProps<{ open: boolean; title: string; wide?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLElement>()
const headingId = useId()
let previous: HTMLElement | null = null
function onKey(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') emit('close')
  if (event.key === 'Tab') {
    const items = panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input,textarea,select,[tabindex="0"]')
    if (!items?.length) { event.preventDefault(); return }
    const first = items[0]!; const last = items[items.length - 1]!
    if (event.shiftKey && document.activeElement === first) { last.focus(); event.preventDefault() }
    else if (!event.shiftKey && document.activeElement === last) { first.focus(); event.preventDefault() }
  }
}
watch(() => props.open, async open => {
  if (open) { previous = document.activeElement as HTMLElement; await nextTick(); panel.value?.querySelector<HTMLElement>('input,textarea,button')?.focus(); document.body.style.overflow = 'hidden' }
  else { document.body.style.overflow = ''; previous?.focus() }
})
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => { document.removeEventListener('keydown', onKey); document.body.style.overflow = '' })
</script>
<template>
  <Teleport to="body"><div v-if="open" class="modal-overlay" @mousedown.self="emit('close')"><section ref="panel" class="modal" :class="{ wide }" role="dialog" aria-modal="true" :aria-labelledby="headingId"><header class="modal-header"><h2 :id="headingId">{{ title }}</h2><button class="icon-button" aria-label="关闭弹窗" @click="emit('close')"><Icon name="X" /></button></header><div class="modal-body"><slot /></div></section></div></Teleport>
</template>
