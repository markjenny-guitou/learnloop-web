<script setup lang="ts">
const props = defineProps<{ ready: boolean; failed: boolean }>()
const emit = defineEmits<{ dismiss: [] }>()
const visible = ref(true)
let mounted = false
let started = 0
let minimum: ReturnType<typeof setTimeout> | undefined
let deadline: ReturnType<typeof setTimeout> | undefined
let motion: MediaQueryList | undefined

function dismiss() {
  if (!visible.value) return
  clearTimeout(minimum)
  clearTimeout(deadline)
  visible.value = false
  emit('dismiss')
}

function reconcile() {
  if (!mounted || !visible.value) return
  if (props.failed || motion?.matches) { dismiss(); return }
  if (props.ready) {
    clearTimeout(minimum)
    minimum = setTimeout(dismiss, Math.max(0, 450 - (performance.now() - started)))
  }
}

onMounted(() => {
  mounted = true
  started = performance.now()
  motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  motion.addEventListener('change', reconcile)
  deadline = setTimeout(dismiss, 950)
  reconcile()
})
watch(() => [props.ready, props.failed], reconcile)
onBeforeUnmount(() => {
  clearTimeout(minimum)
  clearTimeout(deadline)
  motion?.removeEventListener('change', reconcile)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="workspace-intro">
      <div v-if="visible" class="workspace-intro" role="status" aria-label="正在打开知循">
        <div class="workspace-intro-brand" aria-hidden="true">
          <span class="brand-mark workspace-intro-mark"><Icon name="BookOpen" :size="31" /></span>
          <span class="brand-word workspace-intro-word">知循<span>LearnLoop</span></span>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.workspace-intro {
  position: fixed;
  z-index: 110;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: radial-gradient(ellipse 240px 180px at center, var(--accent-soft), transparent), var(--bg);
}

.workspace-intro-brand { display: grid; justify-items: center; gap: 18px; }
.workspace-intro-mark {
  width: 60px;
  height: 60px;
  border-radius: 18px;
  box-shadow: 0 8px 20px #314b3e25;
  animation: intro-mark 390ms var(--ease) both;
}

.workspace-intro-word { font-size: 27px; animation: intro-word 340ms 60ms var(--ease) both; }
.workspace-intro-word > span { font-size: 13px; }
.workspace-intro-leave-active { pointer-events: none; transition: opacity 260ms var(--ease); }
.workspace-intro-leave-active .workspace-intro-brand { transition: transform 260ms var(--ease); }
.workspace-intro-leave-to { opacity: 0; }
.workspace-intro-leave-to .workspace-intro-brand { transform: translateY(-8px); }
@keyframes intro-mark {
  from { transform: translateY(8px) scale(.88); opacity: .28; }
  to { transform: none; opacity: 1; }
}
@keyframes intro-word {
  from { transform: translateY(6px); opacity: 0; }
  to { transform: none; opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .workspace-intro { display: none; }
}
</style>
