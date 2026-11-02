import type { Ref } from 'vue'

/** One observer per page; motion never controls data loading or keyboard access. */
export function usePageMotion(root: Ref<HTMLElement | undefined>, view: Ref<string>, ready: Ref<boolean>) {
  let observer: IntersectionObserver | undefined
  let disposed = false
  const reveal = async () => {
    observer?.disconnect()
    await nextTick()
    if (disposed || !ready.value || !root.value) return
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const nodes = root.value.querySelectorAll<HTMLElement>('.hero-card,.focus-card,.stat-card,.dashboard-bottom .panel,.assistant-nudge,.quiz-history,.settings-panel,.note-card,.event-panel')
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entry.target.classList.remove('reveal-pending')
        entry.target.classList.add('reveal-visible')
        observer?.unobserve(entry.target)
      }
    }, { rootMargin: '0px 0px -20px 0px', threshold: .06 })
    for (const node of nodes) {
      // The page transition already animates content above the fold.
      if (node.getBoundingClientRect().top < window.innerHeight - 20) continue
      node.classList.add('reveal-pending')
      observer.observe(node)
    }
  }
  watch([view, ready], reveal, { flush: 'post' })
  onMounted(reveal)
  onBeforeUnmount(() => { disposed = true; observer?.disconnect() })
  return { refreshMotion: reveal }
}
