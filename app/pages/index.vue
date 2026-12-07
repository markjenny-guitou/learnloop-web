<script setup lang="ts">
import type { View, Material, Chunk } from '../../shared/types'
import { today, localDate } from '../../shared/learning'
import { db } from '../lib/database'
import { MAX_UPLOAD_FILES } from '../composables/useLearning'

const store = useLearning()
const { ready, courses, courseId, course, materials, currentMaterials, supersededIds, tasks, notes, events, ai, modelPending, busy, status, error, toast, uploadResults, dailyMinutes, planDays, goal, draft, draftReason, completed, todayTasks, focusMinutes } = store
const agent = useAgent(store)
const { messages, running } = agent
const route = useRoute(); const router = useRouter()
const nav = [
  { id: 'overview', label: '学习总览', icon: 'LayoutDashboard' },
  { id: 'materials', label: '我的资料', icon: 'FolderOpen' },
  { id: 'workspace', label: 'AI 学习助手', icon: 'Sparkles' },
  { id: 'plan', label: '学习计划', icon: 'CalendarDays' },
  { id: 'quiz', label: '智慧出题', icon: 'BookOpenCheck' },
  { id: 'lab', label: '理解验证', icon: 'Target' },
  { id: 'review', label: '学习回顾', icon: 'RefreshCw' },
  { id: 'notes', label: '我的笔记', icon: 'StickyNote' },
  { id: 'research', label: '证据实验室', icon: 'Database' }
]
const view = computed<View>(() => [...nav.map(n => n.id), 'settings'].includes(String(route.query.view)) ? route.query.view as View : 'overview')
const viewLabel = computed(() => nav.find(n => n.id === view.value)?.label ?? '设置与数据')
const mobileNav = ref(false)
const introActive = ref(true)
const sidebarCollapsed = ref(false)
const sidebarTouched = ref(false)
const isMobile = ref(false)
const sidebar = ref<HTMLElement>()
const content = ref<HTMLElement>()
const sidebarHidden = computed(() => isMobile.value ? !mobileNav.value : sidebarCollapsed.value)
const { refreshMotion } = usePageMotion(content, view, ready)
let viewportQuery: MediaQueryList | undefined
const updateViewport = () => { isMobile.value = viewportQuery?.matches ?? false; if (!isMobile.value) mobileNav.value = false }
let navigationTrigger: HTMLElement | null = null
watch(mobileNav, async open => {
  if (open) {
    navigationTrigger = document.activeElement as HTMLElement
    document.body.style.overflow = 'hidden'
    await nextTick()
    sidebar.value?.querySelector<HTMLElement>('.main-nav button')?.focus()
  } else {
    document.body.style.overflow = modal.value ? 'hidden' : ''
    await nextTick()
    if (!modal.value && navigationTrigger?.isConnected) navigationTrigger.focus()
  }
})
function go(next: string) {
  if (view.value !== next) void router.push({ query: next === 'overview' ? {} : { view: next } })
  mobileNav.value = false
}
const modal = ref<'upload' | 'course' | 'plan' | 'note' | 'search' | 'help' | 'delete' | null>(null)
watch(modal, value => { if (value) mobileNav.value = false })
const selectedFiles = ref<File[]>([])
const consent = ref(false)
const uploadLimitMessage = ref('')
const dragging = ref(false)
watch(modal, (value, previous) => {
  if (previous !== 'upload' || value === 'upload') return
  selectedFiles.value = []
  consent.value = false
  uploadLimitMessage.value = ''
  dragging.value = false
}, { flush: 'sync' })
const fileInput = ref<HTMLInputElement>()
const newCourse = ref('')
const searchQuery = ref('')
const materialFilter = ref('全部资料')
const noteTitle = ref(''); const noteBody = ref('')
const feedbackValue = ref('还不错'); const feedbackText = ref('')
const prompt = ref('')
const chatScroll = ref<HTMLElement>()
const readerMaterial = ref<Material | null>(null)
const readerChunks = ref<Chunk[]>([])
const highlightId = ref('')
const deleteTarget = ref<Material | null>(null)
const selectedDate = ref(today())
const focusSeconds = ref(25 * 60)
const focusActive = ref(false)
let focusOwner = ''
let focusEnd = 0
let focusInterval: ReturnType<typeof setInterval> | undefined
const focusTime = computed(() => `${String(Math.floor(focusSeconds.value / 60)).padStart(2, '0')}:${String(focusSeconds.value % 60).padStart(2, '0')}`)
const now = new Date()
const dateLabel = now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
const monthLabel = now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' })
const weekdays = computed(() => {
  const monday = new Date(); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7)
  return Array.from({ length: 7 }, (_, index) => { const date = new Date(monday); date.setDate(date.getDate() + index); return { date: localDate(date), day: date.getDate(), label: ['一', '二', '三', '四', '五', '六', '日'][index] } })
})
const selectedTasks = computed(() => tasks.value.filter(t => t.date === selectedDate.value))
const totalChunks = computed(() => materials.value.reduce((sum, m) => sum + m.chunkCount, 0))
const completion = computed(() => tasks.value.length ? Math.round(completed.value / tasks.value.length * 100) : 0)
const filteredMaterials = computed(() => materials.value.filter(m => m.name.toLowerCase().includes(searchQuery.value.toLowerCase()) && (materialFilter.value === '全部资料' || m.type === materialFilter.value)))
const filteredNotes = computed(() => notes.value.filter(n => `${n.title} ${n.body}`.toLowerCase().includes(searchQuery.value.toLowerCase())))
const stats = computed(() => [
  { label: '学习资料', value: String(materials.value.length).padStart(2, '0'), unit: '份', icon: 'FolderOpen', detail: materials.value.length ? `${totalChunks.value} 个可检索片段` : '知识从你的资料开始', color: 'mint' },
  { label: '完成任务', value: String(completed.value).padStart(2, '0'), unit: '项', icon: 'CheckCheck', detail: tasks.value.length ? `共 ${tasks.value.length} 项学习安排` : '为目标安排一小步', color: 'blue' },
  { label: '累计专注', value: String(focusMinutes.value).padStart(2, '0'), unit: '分钟', icon: 'Clock3', detail: '每一段投入都值得记录', color: 'peach' },
  { label: '学习笔记', value: String(notes.value.length).padStart(2, '0'), unit: '篇', icon: 'StickyNote', detail: '把思考留在自己的笔记里', color: 'purple' }
])
function sizeLabel(size: number) { return size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB` }
function shortDate(value: string) { return new Date(value).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) }
function documentName(id?: string) { return materials.value.find(m => m.id === id)?.name ?? '来源资料已移除' }
function setUploadFiles(files: File[]) {
  consent.value = false
  uploadLimitMessage.value = files.length > MAX_UPLOAD_FILES ? `已选择 ${files.length} 份文件。一次最多添加 ${MAX_UPLOAD_FILES} 份，请重新选择或分批上传。` : ''
  selectedFiles.value = uploadLimitMessage.value ? [] : files
}
function selectFiles(event: Event) {
  const input = event.target as HTMLInputElement
  setUploadFiles(Array.from(input.files ?? []))
  input.value = ''
}
function dropFiles(event: DragEvent) {
  dragging.value = false
  setUploadFiles(Array.from(event.dataTransfer?.files ?? []))
}
async function startUpload() {
  const authorized = consent.value && ai.value.configured
  if (!ready.value || busy.value || !selectedFiles.value.length || (ai.value.configured && !authorized)) return
  const files = [...selectedFiles.value]
  modal.value = null
  if (view.value !== 'materials') go('materials')
  await store.upload(files, authorized)
}
function retryUpload() {
  setUploadFiles(uploadResults.value.filter(result => result.state === 'failed').map(result => result.file))
  modal.value = 'upload'
}
async function openMaterial(material: Material, chunkId = '') {
  readerChunks.value = (await db.chunks.where('documentId').equals(material.id).toArray()).sort((a, b) => a.page - b.page || a.order - b.order)
  readerMaterial.value = material; highlightId.value = chunkId
  await nextTick(); if (chunkId) document.getElementById(`chunk-${chunkId}`)?.scrollIntoView({ block: 'center' })
}
async function openSource(chunk: Chunk) { const material = materials.value.find(m => m.id === chunk.documentId); if (material) await openMaterial(material, chunk.id); else store.notify('来源资料已移除') }
function openSourceId(id: string) { const chunk = messages.value.flatMap(m => m.sources).find(c => c.id === id); if (chunk) openSource(chunk) }
async function submitPrompt(text = prompt.value) { if (!text.trim() || running.value) return; prompt.value = ''; go('workspace'); await agent.run(text) }
function beginPlan() { if (!currentMaterials.value.length) { modal.value = 'upload'; return }; modal.value = 'plan' }
function createDraft() { store.localDraft(); modal.value = null; go('plan') }
async function aiPlan() { modal.value = null; await submitPrompt(`请读取学习状态，并根据已上传资料制定未来 ${planDays.value} 天的学习计划草案，每日最多 ${dailyMinutes.value} 分钟。我的目标：${goal.value || '有节奏地阅读和回顾已上传资料'}。请调用计划草案工具，等待我确认。`) }
async function confirmDelete() { if (!deleteTarget.value) return; await store.deleteMaterial(deleteTarget.value.id); modal.value = null; deleteTarget.value = null }
async function createNote() { await store.saveNote(noteTitle.value, noteBody.value); noteTitle.value = ''; noteBody.value = ''; modal.value = null }
function exportData() {
  const payload = { version: 1, exportedAt: new Date().toISOString(), course: course.value, materials: materials.value, tasks: tasks.value, notes: notes.value, events: events.value }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob)
  const link = document.createElement('a'); link.href = url; link.download = `知循-${course.value?.name}-${today()}.json`; link.click(); URL.revokeObjectURL(url)
  store.notify('学习记录已导出（不含资料全文与向量）')
}
function focusToggle() {
  if (focusActive.value) { focusActive.value = false; return }
  focusOwner = courseId.value; focusEnd = Date.now() + focusSeconds.value * 1000; focusActive.value = true
}
function resetFocus() { focusActive.value = false; focusSeconds.value = 1500 }
function globalKeys(event: KeyboardEvent) {
  if (introActive.value) return
  if (event.key === 'Escape' && mobileNav.value) { mobileNav.value = false; return }
  if (event.key === 'Tab' && mobileNav.value && sidebar.value) {
    const items = Array.from(sidebar.value.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),select:not(:disabled)')).filter(item => item.getClientRects().length)
    const first = items[0]; const last = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) { last?.focus(); event.preventDefault() }
    else if (!event.shiftKey && document.activeElement === last) { first?.focus(); event.preventDefault() }
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); modal.value = 'search' }
}
watch(courseId, () => { agent.reset(); selectedDate.value = today(); searchQuery.value = ''; if (modal.value === 'upload') modal.value = null })
watch(() => [...supersededIds.value].sort().join('|'), () => { agent.reset(); store.draft.value = [] })
watch(() => route.query.view, () => { searchQuery.value = '' })
watch(() => messages.value.map(m => m.text).join(''), async () => {
  const el = chatScroll.value; const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 160
  if (nearBottom) { await nextTick(); chatScroll.value?.scrollTo({ top: chatScroll.value.scrollHeight, behavior: 'smooth' }) }
})
onMounted(async () => {
  viewportQuery = window.matchMedia('(max-width: 760px)'); updateViewport(); viewportQuery.addEventListener('change', updateViewport)
  await store.initialize(); document.addEventListener('keydown', globalKeys)
  focusInterval = setInterval(() => { if (!focusActive.value) return; focusSeconds.value = Math.max(0, Math.ceil((focusEnd - Date.now()) / 1000)); if (!focusSeconds.value) { focusActive.value = false; focusSeconds.value = 1500; store.recordFocus(25, focusOwner) } }, 500)
})
onBeforeUnmount(() => { document.removeEventListener('keydown', globalKeys); viewportQuery?.removeEventListener('change', updateViewport); clearInterval(focusInterval); document.body.style.overflow = '' })
</script>

<template>
  <div class="app-shell" :class="{ 'nav-collapsed': sidebarCollapsed, 'nav-animated': sidebarTouched }" :inert="introActive">
    <WorkspaceIntro :ready="ready" :failed="Boolean(error)" @dismiss="introActive = false" />
    <a href="#main-content" class="skip-link" @click="content?.focus()">跳到主要内容</a>
    <div v-if="mobileNav" class="sidebar-scrim" @click="mobileNav = false" />
    <aside id="app-sidebar" ref="sidebar" class="sidebar" :class="{ open: mobileNav }" :inert="sidebarHidden" :aria-hidden="sidebarHidden" :role="isMobile && mobileNav ? 'dialog' : undefined" :aria-modal="isMobile && mobileNav ? true : undefined" aria-label="工作台导航">
      <a href="/" class="brand" @click.prevent="go('overview')"><span class="brand-mark"><Icon name="BookOpen" :size="23" /><i /></span><span class="brand-word">知循<span>LearnLoop</span></span></a>
      <div class="space-selector"><span class="space-avatar"><Icon name="GraduationCap" :size="19" /></span><div><small>个人学习空间</small><select :value="courseId" aria-label="切换学习空间" :disabled="running || busy" @change="store.switchCourse(($event.target as HTMLSelectElement).value)"><option v-for="item in courses" :key="item.id" :value="item.id">{{ item.name }}</option></select></div><button class="space-add" title="创建学习空间" aria-label="创建学习空间" :disabled="running || busy" @click="modal = 'course'"><Icon name="Plus" :size="16" /></button></div>
      <div class="nav-caption">我的工作台</div>
      <nav class="main-nav" aria-label="主导航"><button v-for="item in nav" :key="item.id" :class="{ active: view === item.id }" :aria-label="item.label" :aria-current="view === item.id ? 'page' : undefined" @click="go(item.id)"><Icon :name="item.icon" :size="19" /><span>{{ item.label }}</span><span v-if="item.id === 'workspace'" class="ai-nav-tag">AI</span><span v-if="item.id === 'materials' && materials.length" class="nav-count">{{ materials.length }}</span></button></nav>
      <div class="sidebar-bottom"><div class="sidebar-message"><span class="small-leaf"><Icon name="Leaf" :size="19" /></span><strong>学习，从自己的资料开始</strong><p>上传、理解、回顾。<br>让每一份投入都有回响。</p><button @click="modal = 'upload'">添加学习资料 <Icon name="Plus" :size="15" /></button></div><button class="sidebar-settings" :class="{ selected: view === 'settings' }" @click="go('settings')"><Icon name="Settings2" :size="18" />设置与数据</button><div class="profile"><div class="profile-avatar">我</div><div><strong>我的学习旅程</strong><small>个人工作空间</small></div><span class="online-dot" title="本地存储已启用" /></div></div>
    </aside>

    <div class="main-shell" :inert="isMobile && mobileNav">
      <header class="topbar"><div class="breadcrumb"><button class="icon-button sidebar-toggle" :aria-label="sidebarCollapsed ? '展开侧栏' : '收起侧栏'" :aria-expanded="!sidebarCollapsed" aria-controls="app-sidebar" @click="sidebarTouched = true; sidebarCollapsed = !sidebarCollapsed"><Icon :name="sidebarCollapsed ? 'PanelLeftOpen' : 'PanelLeftClose'" :size="19" /></button><button class="icon-button mobile-menu" aria-label="打开导航" :aria-expanded="mobileNav" aria-controls="app-sidebar" @click="mobileNav = true"><Icon name="Menu" /></button><span>工作台</span><Icon name="ChevronRight" :size="13" /><strong>{{ viewLabel }}</strong></div><div class="topbar-right"><button class="search-trigger" @click="modal = 'search'"><Icon name="Search" :size="16" /><span>搜索你的资料</span><kbd>Ctrl K</kbd></button><span class="header-divider" /><span class="local-status"><i />本地空间</span><button class="icon-button" aria-label="使用帮助" @click="modal = 'help'"><Icon name="CircleHelp" :size="20" /></button><div class="top-avatar">我</div></div></header>

      <main id="main-content" ref="content" class="main-content" :class="{ 'workspace-content': view === 'workspace' }" tabindex="-1" :aria-label="viewLabel" :aria-busy="!ready || busy">
        <div v-if="error" class="error-banner" role="alert"><Icon name="AlertCircle" :size="18" /><span>{{ error }}</span><button class="icon-button" aria-label="关闭错误提示" @click="error = ''"><Icon name="X" :size="16" /></button></div>
        <div v-if="busy" class="processing-banner" role="status"><Icon name="LoaderCircle" :size="17" class="spin" />{{ status }}</div>
        <div v-if="!ready" class="app-loading" role="status"><span class="loading-label"><Icon name="LoaderCircle" class="spin" :size="17" />正在打开你的学习空间</span><div class="skeleton skeleton-title" /><div class="skeleton skeleton-line" /><div class="skeleton skeleton-hero" /><div class="skeleton-grid"><span v-for="n in 4" :key="n" class="skeleton" /></div></div>
        <Transition name="page" mode="out-in" @after-enter="refreshMotion"><div v-if="ready" :key="view" :data-view="view" class="view-scene" :class="{ 'is-workspace': view === 'workspace' }">
        <template v-if="view === 'overview'">
          <div class="page-heading"><div><div class="eyebrow"><span />YOUR PERSONAL LEARNING SPACE</div><h1>今天，也向前一小步 <span class="greeting-spark" aria-hidden="true">✦</span></h1><p>不必一次学会所有。让每一份资料，成为你的下一步。</p></div><span class="date-display"><Icon name="CalendarDays" :size="17" />{{ dateLabel }}</span></div>

          <div class="dashboard-top"><section class="hero-card"><div class="hero-copy"><span class="hero-tag"><span class="tiny-star">✧</span> 由你的资料驱动的 AI 学习</span><h2>把资料，<br>变成<span>真正的理解。</span></h2><p>带上你的课程资料，和 AI 一起理解、规划与回顾。<br>从一个小目标，开始今天的学习。</p><div class="hero-actions"><button class="button dark" @click="modal = 'upload'"><Icon name="Plus" :size="17" />上传我的资料<Icon name="ArrowUpRight" :size="16" /></button><button class="hero-link" @click="modal = 'help'">了解学习流程<Icon name="ArrowRight" :size="16" /></button></div><div class="hero-footnote"><Icon name="ShieldCheck" :size="13" /> 资料由你提供，学习节奏由你掌握</div></div><div class="hero-art" aria-hidden="true"><div class="orbit orbit-one" /><div class="orbit orbit-two" /><div class="art-dot dot-one" /><div class="art-dot dot-two" /><div class="art-card art-back"><span /><span /><span /></div><div class="art-card art-front"><div class="art-book"><Icon name="BookOpen" :size="36" /></div><div class="art-line long" /><div class="art-line medium" /><div class="art-line short" /><div class="art-footer"><i /><i /><i /><b>AI</b></div></div><span class="floating-spark spark-one">✦</span><span class="floating-spark spark-two">✧</span><div class="art-badge"><Icon name="Check" :size="13" /> 每一步，都算数</div></div></section>
          <section class="focus-card"><div class="card-topline"><span><Icon name="Timer" :size="17" />此刻，专注一下</span><span class="quiet-tag">FOCUS</span></div><div class="focus-ring" :style="{ '--progress': `${(1500 - focusSeconds) / 1500 * 360}deg` }"><div><span class="focus-time">{{ focusTime }}</span><small>{{ focusActive ? '只专注眼前这一件事' : '给自己一段安静的时间' }}</small></div></div><div class="focus-actions"><button class="button focus-button" @click="focusToggle"><Icon :name="focusActive ? 'Pause' : 'Play'" :size="15" />{{ focusActive ? '暂停专注' : focusSeconds < 1500 ? '继续专注' : '开始专注' }}</button><button class="icon-button" aria-label="重置专注计时" @click="resetFocus"><Icon name="RotateCcw" :size="17" /></button></div><p>25 分钟，和更好的自己靠近一点</p></section></div>

          <div class="stats-grid"><section v-for="stat in stats" :key="stat.label" class="stat-card"><div class="stat-title">{{ stat.label }}<span class="stat-icon" :class="stat.color"><Icon :name="stat.icon" :size="18" /></span></div><div class="stat-number">{{ stat.value }}<small>{{ stat.unit }}</small></div><p>{{ stat.detail }}</p></section></div>

          <div class="dashboard-bottom"><div class="dashboard-left"><section class="panel today-panel"><div class="section-title"><h2><span class="title-line" />{{ selectedDate === today() ? '今日学习安排' : `${selectedDate.slice(5)} 学习安排` }}<span class="count-pill">{{ selectedTasks.length }}</span></h2><button class="text-button" @click="go('plan')">查看全部<Icon name="ArrowRight" :size="15" /></button></div><div v-if="!selectedTasks.length" class="empty-schedule"><div class="empty-illustration"><Icon name="CalendarDays" :size="30" /><span>+</span></div><div><h3>为今天，安排一点小进步</h3><p>从你的资料出发，制定一份适合自己的计划。</p><button class="text-button green" @click="beginPlan">创建学习计划<Icon name="ArrowRight" :size="15" /></button></div></div><div v-else class="task-list"><div v-for="task in selectedTasks.slice(0, 4)" :key="task.id" class="task-row"><button class="task-check" :class="{ checked: task.done }" :aria-label="task.done ? '重新打开任务' : '完成任务'" @click="store.toggleTask(task)"><Icon v-if="task.done" name="Check" :size="13" /></button><div><strong :class="{ struck: task.done }">{{ task.title }}</strong><small>{{ documentName(task.documentId) }}</small></div><span class="task-duration"><Icon name="Clock3" :size="13" />{{ task.minutes }} 分钟</span></div></div></section>
          <section class="panel recent-panel"><div class="section-title"><h2><span class="title-line" />最近添加的资料</h2><button class="text-button" @click="go('materials')">全部资料<Icon name="ArrowRight" :size="15" /></button></div><div v-if="!materials.length" class="material-drop-mini" role="button" tabindex="0" @click="modal = 'upload'" @keydown.enter="modal = 'upload'"><span class="upload-box"><Icon name="Upload" :size="22" /></span><strong>你的知识空间，等待第一份资料</strong><p>支持 PDF、Markdown、TXT · 不预置教学内容</p><span class="mini-upload-link">选择文件<Icon name="Plus" :size="13" /></span></div><button v-for="material in materials.slice(0, 3)" :key="material.id" class="recent-file" @click="openMaterial(material)"><span class="file-icon" :class="material.type.toLowerCase()"><Icon name="FileText" :size="20" /></span><span class="recent-file-name"><strong>{{ material.name }}</strong><small>{{ material.chunkCount }} 个片段 · {{ sizeLabel(material.size) }}</small></span><span class="file-status">{{ material.indexed ? '语义索引' : '本地检索' }}</span><Icon name="ChevronRight" :size="16" /></button></section></div>
          <div class="dashboard-right"><section class="panel rhythm-panel"><div class="section-title"><h2>我的学习节奏</h2><span class="muted month-label">{{ monthLabel }}</span></div><div class="week-strip"><button v-for="day in weekdays" :key="day.date" :class="{ selected: selectedDate === day.date, today: day.date === today() }" @click="selectedDate = day.date"><small>{{ day.label }}</small><strong>{{ day.day }}</strong><i :class="{ has: tasks.some(t => t.date === day.date) }" /></button></div><div class="progress-summary"><span>计划完成进度</span><strong>{{ tasks.length ? `${completion}%` : '等待开始' }}</strong></div><div class="progress-track"><span :style="{ width: `${completion}%` }" /></div><p class="rhythm-note">{{ tasks.length ? `已完成 ${completed} / ${tasks.length} 项任务，按自己的节奏继续。` : '计划会随着你的学习记录，慢慢清晰起来。' }}</p></section>
          <section class="assistant-nudge"><span class="nudge-icon"><Icon name="Sparkles" :size="20" /></span><div><h3>你的 AI 学习搭子</h3><p>{{ ai.configured ? '带着资料来，带着理解离开。' : '上传资料即可检索，连接模型开启更多能力。' }}</p></div><button class="round-arrow" aria-label="打开 AI 学习助手" @click="go('workspace')"><Icon name="ArrowUpRight" :size="19" /></button><div class="nudge-tags"><span>来源可追溯</span><span>计划可调整</span><span>节奏由你定</span></div></section></div></div>
          <footer class="page-footer"><span><Icon name="Leaf" :size="13" />不积跬步，无以至千里。今天的每一小步，都在算数。</span><span>LearnLoop · v0.1</span></footer>
        </template>

        <template v-else-if="view === 'materials'">
          <div class="page-heading"><div><div class="eyebrow">YOUR KNOWLEDGE, YOUR SPACE</div><h1>我的学习资料</h1><p>把分散的资料放在一起，让每一次查找都有依据。</p></div><button class="button dark" :disabled="busy || !ready" @click="modal = 'upload'"><Icon name="Plus" :size="17" />上传资料</button></div>
          <div class="info-strip"><Icon name="ShieldCheck" :size="18" /><span>资料文本保存在当前浏览器。{{ ai.configured ? '建立语义索引时会向模型服务发送资料文本。' : '当前为本地关键词检索，未发送至模型服务。' }}</span></div>
          <section v-if="uploadResults.length" class="panel upload-results" aria-label="导入结果"><div class="section-title"><h2>本批导入结果</h2><button class="text-button" type="button" @click="uploadResults = []">关闭结果</button></div><ul><li v-for="(result, index) in uploadResults" :key="index"><strong>{{ result.file.name }}</strong><span :class="{ 'upload-failure': result.state === 'failed' }">{{ result.message }}</span></li></ul><button v-if="uploadResults.some(result => result.state === 'failed')" class="button secondary" type="button" :disabled="busy" @click="retryUpload">重新选择失败文件</button></section><section class="panel material-library"><div class="library-toolbar"><div class="filter-tabs"><button v-for="filter in ['全部资料','PDF','MD','TXT']" :key="filter" :class="{ active: materialFilter === filter }" @click="materialFilter = filter">{{ filter }}</button></div><label class="inline-search"><Icon name="Search" :size="16" /><input v-model="searchQuery" placeholder="搜索文件名称…" aria-label="搜索文件名称" /></label></div><div v-if="!filteredMaterials.length" class="large-empty"><span class="large-empty-icon"><Icon name="FolderOpen" :size="40" /></span><h2>{{ materials.length ? '没有找到匹配的资料' : '从第一份资料开始' }}</h2><p>{{ materials.length ? '试着调整关键词或文件类型。' : '你的课件、笔记与文档，都可以成为学习的起点。' }}</p><button v-if="!materials.length" class="button dark" @click="modal = 'upload'"><Icon name="Upload" :size="16" />选择本地资料</button></div><div v-else class="file-table"><div class="file-table-head"><span>资料名称</span><span>索引状态</span><span>添加时间</span><span>操作</span></div><div v-for="material in filteredMaterials" :key="material.id" class="file-table-row"><button class="file-name-button" @click="openMaterial(material)"><span class="file-icon" :class="material.type.toLowerCase()"><Icon name="FileText" :size="22" /></span><span><strong>{{ material.name }}</strong><small v-if="supersededIds.has(material.id)" class="material-version-label">历史版本</small><small>{{ material.pages }} {{ material.type === 'PDF' ? '页' : '份文档' }} · {{ material.chunkCount }} 片段 · {{ sizeLabel(material.size) }}</small></span></button><span class="status-badge" :class="{ semantic: material.indexed }"><i />{{ material.indexed ? '语义 + 关键词' : '关键词检索' }}</span><span class="muted">{{ shortDate(material.createdAt) }}</span><div class="row-actions"><button class="icon-button" :disabled="busy || running || !ai.configured" title="建立语义索引" aria-label="建立语义索引" @click="store.reindex(material)"><Icon name="RefreshCw" :size="16" /></button><button class="icon-button danger" :disabled="busy || running" title="删除资料" aria-label="删除资料" @click="deleteTarget = material; modal = 'delete'"><Icon name="Trash2" :size="16" /></button></div></div></div></section>
        </template>

        <template v-else-if="view === 'workspace'">
          <div class="workspace-header"><div><span class="eyebrow">LEARN WITH YOUR MATERIALS</span><h1>AI 学习助手<span class="beta-tag">BETA</span></h1></div><div class="workspace-header-actions"><span class="model-state" :class="{ connected: ai.configured }"><i />{{ ai.configured ? ai.model : '本地检索模式' }}</span><button class="icon-button" title="清空本次会话" aria-label="清空本次会话" :disabled="running" @click="agent.clear"><Icon name="RotateCcw" :size="17" /></button></div></div>
          <div v-if="store.practiceProposal.value" class="research-notice">助手已准备针对性复测草案：{{store.practiceProposal.value.target}}<button class="text-button" @click="go('quiz')">前往智慧出题确认</button></div><div class="workspace-layout"><section class="chat-panel"><div ref="chatScroll" class="chat-scroll"><div v-if="!messages.length" class="chat-welcome"><span class="assistant-logo"><Icon name="Sparkles" :size="32" /></span><h2>把资料带来，把困惑留下。</h2><p>从你的资料出发，一起找到有依据的答案。<br>每一个回答，都可以回到原文。</p><div class="welcome-actions"><button @click="submitPrompt('请检索与我最近学习反馈相关的资料，说明可供回顾的来源。')"><Icon name="Search" :size="20" /><strong>在资料中找答案</strong><span>检索片段，回到原文</span><Icon name="ArrowUpRight" :size="15" /></button><button @click="beginPlan"><Icon name="CalendarDays" :size="20" /><strong>规划下一步学习</strong><span>按你的时间与目标安排</span><Icon name="ArrowUpRight" :size="15" /></button></div><div v-if="!materials.length" class="chat-upload-hint"><Icon name="FolderOpen" :size="17" />还没有资料，先上传一份吧<button class="text-button green" @click="modal = 'upload'">上传资料<Icon name="ArrowRight" :size="14" /></button></div></div><article v-for="message in messages" :key="message.id" class="message" :class="message.role"><span class="message-avatar"><Icon v-if="message.role === 'assistant'" name="Sparkles" :size="17" /><template v-else>我</template></span><div class="message-body"><div class="message-author">{{ message.role === 'assistant' ? '知循助手' : '我' }}<small v-if="message.role === 'assistant'">{{ message.status === 'running' ? '处理中' : message.status === 'error' ? '处理未完成' : message.status === 'cancelled' ? '已停止' : ai.configured ? 'AI 辅助 · 请核对来源' : '本地检索' }}</small></div><details v-if="message.traces.length" class="trace-list" :open="message.status === 'running'"><summary><Icon name="Zap" :size="13" />执行轨迹 · {{ message.traces.length }} 个步骤<Icon name="ChevronDown" :size="13" /></summary><div v-for="trace in message.traces" :key="trace.id" class="trace-item"><Icon :name="trace.state === 'running' ? 'LoaderCircle' : trace.state === 'done' ? 'CheckCircle2' : 'AlertCircle'" :size="14" :class="{ spin: trace.state === 'running', 'trace-error': trace.state === 'error' }" /><span>{{ trace.label }}<small>{{ trace.detail }}</small></span></div></details><MarkdownContent :text="message.text" :source-ids="message.sources.map(s => s.id)" @source="openSourceId" /><AnswerEvidence v-if="message.role === 'assistant' && message.status === 'done' && ai.configured && message.sources.length" :answer="message.text" :sources="message.sources" :config="ai" @source="openSourceId" /><span v-if="message.status === 'running'" class="typing-dot" /><div v-if="message.sources.length" class="source-chips"><button v-for="(source, index) in message.sources" :key="source.id" @click="openSource(source)"><Icon name="Link" :size="12" />{{ index + 1 }} · {{ documentName(source.documentId) }}<small>第 {{ source.page }} {{ documentName(source.documentId).toLowerCase().endsWith('.pdf') ? '页' : '段' }}</small></button></div><button v-if="message.role === 'assistant' && message.status === 'done' && message.text" class="text-button save-answer" @click="store.saveNote('来自学习助手的记录', message.text, message.sources.map(s => s.id))"><Icon name="StickyNote" :size="13" />保存到笔记</button></div></article></div><div class="composer-area"><div v-if="draft.length" class="draft-chat-notice"><Icon name="CalendarDays" :size="16" /><span>有 {{ draft.length }} 项计划草案，等待你确认</span><button class="text-button green" @click="go('plan')">查看草案<Icon name="ArrowRight" :size="14" /></button></div><form class="composer" @submit.prevent="submitPrompt()"><textarea v-model="prompt" rows="2" aria-label="向学习助手提问" placeholder="从你的资料出发，想一起弄清楚什么？" :disabled="running" @keydown.enter.exact.prevent="submitPrompt()" /><div class="composer-toolbar"><span><Icon name="FolderOpen" :size="14" />{{ materials.length }} 份资料 · 当前学习空间</span><button v-if="running" type="button" class="send-button stop" aria-label="停止生成" @click="agent.stop"><Icon name="Square" :size="16" /></button><button v-else type="submit" class="send-button" aria-label="发送请求" :disabled="!prompt.trim() || !ready"><Icon name="ArrowUp" :size="20" /></button></div></form><p class="composer-disclaimer">{{ ai.configured ? 'AI 结果仅供辅助，请结合来源核实。Shift + Enter 换行。' : '尚未配置模型：仅返回本地检索来源，不生成 AI 内容。' }}</p></div></section><aside class="workspace-context"><div class="section-title"><h2><Icon name="BookOpen" :size="17" />本次学习资料</h2><button class="icon-button" aria-label="添加资料" @click="modal = 'upload'"><Icon name="Plus" :size="17" /></button></div><p class="context-description">仅使用当前空间的资料，不混入其他课程。</p><div v-if="!materials.length" class="context-empty"><Icon name="FileText" :size="30" /><span>还没有学习资料</span></div><button v-for="material in materials" :key="material.id" class="context-file" @click="openMaterial(material)"><Icon name="FileText" :size="18" /><span><strong>{{ material.name }}</strong><small>{{ material.chunkCount }} 片段 · {{ material.indexed ? '语义索引' : '关键词' }}</small></span></button><div class="context-tip"><Icon name="ShieldCheck" :size="18" /><h3>每一份依据，都可查证</h3><p>点击回答中的来源，查看对应资料片段。资料不足时，助手会明确说明。</p></div><button class="button secondary full" @click="go('settings')"><Icon name="Settings2" :size="15" />{{ ai.configured ? '查看模型设置' : '连接 AI 模型' }}</button></aside></div>
        </template>

        <template v-else-if="view === 'plan'">
          <div class="page-heading"><div><div class="eyebrow">SMALL STEPS, REAL PROGRESS</div><h1>学习计划</h1><p>把大目标拆成小行动，把节奏留给自己。</p></div><button class="button dark" :disabled="running" @click="beginPlan"><Icon name="Plus" :size="17" />创建计划</button></div><section v-if="draft.length" class="panel plan-draft"><div class="section-title"><h2><Icon name="Sparkles" :size="19" />待确认的计划草案</h2><span class="status-badge">尚未保存</span></div><p>{{ draftReason }}</p><div v-for="(task, index) in draft" :key="index" class="draft-task"><span class="draft-number">{{ String(index + 1).padStart(2, '0') }}</span><input v-model="task.title" aria-label="草案任务名称" maxlength="160" /><input v-model="task.date" type="date" aria-label="草案任务日期" :min="today()" /><input v-model.number="task.minutes" type="number" min="5" :max="dailyMinutes" aria-label="草案任务时长" /><small>分钟</small><button class="icon-button" aria-label="移除此草案任务" @click="draft.splice(index, 1)"><Icon name="X" :size="15" /></button></div><div class="draft-footer"><span>每日预算 {{ dailyMinutes }} 分钟 · 可直接编辑后保存</span><div><button class="button secondary" @click="draft = []">放弃草案</button><button class="button dark" @click="store.acceptDraft"><Icon name="Check" :size="15" />确认加入计划</button></div></div></section><AdaptiveLearning :store="store" compact /><div class="plan-summary"><span><Icon name="CalendarDays" :size="20" /><strong>{{ tasks.length }}</strong>项安排</span><span><Icon name="CheckCircle2" :size="20" /><strong>{{ completed }}</strong>项完成</span><span><Icon name="Clock3" :size="20" /><strong>{{ tasks.filter(t => !t.done).reduce((sum, t) => sum + t.minutes, 0) }}</strong>分钟待投入</span></div><section class="panel"><div v-if="!tasks.length" class="large-empty"><span class="large-empty-icon"><Icon name="CalendarDays" :size="40" /></span><h2>你的下一步，由你决定</h2><p>上传资料后，按可用时间生成计划，也可以在草案中自己调整。</p><button class="button dark" @click="beginPlan">创建第一份计划<Icon name="ArrowRight" :size="16" /></button></div><div v-else class="all-tasks"><div v-for="date in [...new Set(tasks.map(t => t.date))]" :key="date" class="task-day"><h3>{{ date === today() ? '今天' : date }}<small>{{ date }}</small></h3><div v-for="task in tasks.filter(t => t.date === date)" :key="task.id" class="task-row"><button class="task-check" :class="{ checked: task.done }" :aria-label="task.done ? '重新打开任务' : '完成任务'" @click="store.toggleTask(task)"><Icon v-if="task.done" name="Check" :size="13" /></button><div><strong :class="{ struck: task.done }">{{ task.title }}</strong><small>{{ documentName(task.documentId) }}</small></div><span class="task-duration">{{ task.minutes }} 分钟</span><button class="icon-button danger" aria-label="删除任务" @click="store.removeTask(task.id)"><Icon name="Trash2" :size="15" /></button></div></div></div></section>
        </template>

        <template v-else-if="view === 'quiz'"><QuizWorkspace :store="store" @navigate="go" /></template>
        <template v-else-if="view === 'lab'"><LazyPracticeLab :key="courseId" :store="store" @navigate="go" @source="openSource" @quiz="router.push({query:{view:'quiz',session:$event}})" /></template>
        <template v-else-if="view === 'review'">
          <div class="page-heading"><div><div class="eyebrow">REFLECT, THEN MOVE FORWARD</div><h1>学习回顾</h1><p>记录真实感受，让下一次学习更适合你。</p></div></div><AdaptiveLearning :store="store" /><div class="review-discuss"><button class="button secondary" @click="go('quiz')"><Icon name="BookOpenCheck" :size="16" />用资料自测一下</button><button class="button secondary" :disabled="running || !materials.length" @click="submitPrompt('请读取我的真实学习反馈和计划调整记录，提出学习建议。不要推测知识掌握率，修改计划前需要我确认。')"><Icon name="Sparkles" :size="16" />与 AI 讨论学习节奏</button><span>需要配置模型；规则调整无需模型。</span></div><section class="panel event-panel"><div class="section-title"><h2><span class="title-line" />学习足迹</h2><span class="muted">仅记录真实操作</span></div><div v-if="!events.length" class="small-empty">还没有学习足迹，完成任务或留下反馈后会出现在这里。</div><div v-for="event in events.slice(0, 30)" :key="event.id" class="event-row"><span class="event-icon"><Icon :name="event.type === 'feedback' ? 'MessageSquare' : event.type === 'focus' ? 'Clock3' : 'Check'" :size="17" /></span><div><strong>{{ event.label }}</strong><small>{{ event.value || `${event.minutes} 分钟` }}</small></div><time>{{ shortDate(event.createdAt) }} {{ new Date(event.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }}</time></div></section>
        </template>

        <template v-else-if="view === 'research'"><ResearchWorkspace :store="store" /></template>
        <template v-else-if="view === 'notes'">
          <div class="page-heading"><div><div class="eyebrow">THOUGHTS WORTH KEEPING</div><h1>我的学习笔记</h1><p>留住那些“原来如此”的时刻。</p></div><button class="button dark" @click="modal = 'note'"><Icon name="Plus" :size="17" />新建笔记</button></div><label class="inline-search notes-search"><Icon name="Search" :size="16" /><input v-model="searchQuery" placeholder="搜索笔记…" aria-label="搜索笔记" /></label><section v-if="!filteredNotes.length" class="panel large-empty"><span class="large-empty-icon"><Icon name="StickyNote" :size="40" /></span><h2>{{ notes.length ? '没有匹配的笔记' : '让思考，留下来' }}</h2><p>可以手动记录，也可以从学习助手中保存有用的结果。</p><button v-if="!notes.length" class="button secondary" @click="modal = 'note'">写下第一篇笔记<Icon name="Pencil" :size="16" /></button></section><div v-else class="notes-grid"><article v-for="note in filteredNotes" :key="note.id" class="panel note-card"><div class="section-title"><span class="note-date"><Icon name="StickyNote" :size="16" />{{ shortDate(note.createdAt) }}</span><button class="icon-button danger" aria-label="删除笔记" @click="store.deleteNote(note.id)"><Icon name="Trash2" :size="15" /></button></div><h2>{{ note.title }}</h2><MarkdownContent :text="note.body" /><footer>{{ note.sources.length ? `${note.sources.length} 个关联片段 ID · 来源可能随资料删除失效` : '个人记录' }}</footer></article></div>
        </template>

        <template v-else-if="view === 'settings'">
          <div class="page-heading"><div><div class="eyebrow">A SPACE YOU CAN TRUST</div><h1>设置与数据</h1><p>了解能力边界，也掌握自己的学习数据。</p></div></div><ModelConnection :config="ai" :pending="modelPending" @refresh="store.setModelConfig" /><section class="panel settings-panel"><div class="section-title"><h2><Icon name="Database" :size="19" />本地数据</h2></div><div class="setting-row"><div><strong>导出当前空间的学习记录</strong><p>包括资料元数据、计划、笔记与反馈，不含资料全文和向量。</p></div><button class="button secondary" @click="exportData"><Icon name="Download" :size="15" />导出记录</button></div><div class="privacy-note"><Icon name="ShieldCheck" :size="22" /><div><h3>关于你的资料</h3><p>首版保存解析文本与索引，原文件请自行备份。数据仅在当前浏览器，清理网站数据会丢失记录。配置云端模型后，语义索引会发送资料文本，答疑会发送相关片段与必要学习状态。首次上传前会提示确认。</p></div></div></section><section class="panel settings-panel"><div class="section-title"><h2>关于知循</h2><span class="quiet-tag">VERSION 0.1</span></div><p>面向大学生的个人资料驱动学习工作台。平台不预置课程、习题或教学素材。AI 用于学习辅助，结果需要结合原文核实。</p><div class="about-tags"><span>Vue 3 + Nuxt</span><span>本地资料管理</span><span>RAG + 工具调用</span><span>流式交互</span></div></section>
        </template>
        </div></Transition>
      </main>
    </div>

    <Transition name="toast"><div v-if="toast" class="toast-notification" role="status"><Icon name="CheckCircle2" :size="19" />{{ toast }}</div></Transition>
    <AppModal :open="modal === 'upload'" title="添加学习资料" @close="modal = null"><p class="modal-intro">从自己的资料出发，让学习有据可依。</p><input ref="fileInput" type="file" accept=".pdf,.md,.txt" multiple hidden @change="selectFiles" /><div class="upload-dropzone" :class="{ dragging }" role="button" tabindex="0" @click="fileInput?.click()" @keydown.enter="fileInput?.click()" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="dropFiles"><span class="large-empty-icon"><Icon name="Upload" :size="32" /></span><h3>点击选择，或将文件拖到这里</h3><p>文本型 PDF、Markdown、TXT</p><small>每份不超过 20 MB · PDF 最多 150 页 · 一次最多 8 份</small></div><p v-if="uploadLimitMessage" class="agent-error" role="alert">{{ uploadLimitMessage }}</p><div v-if="selectedFiles.length" class="selected-files"><div v-for="file in selectedFiles" :key="file.name"><Icon name="FileText" :size="16" /><span>{{ file.name }}</span><small>{{ sizeLabel(file.size) }}</small></div></div><label v-if="ai.configured" class="consent-checkbox"><input v-model="consent" type="checkbox" />我了解：语义索引会将资料文本发送到配置的模型服务；答疑会发送相关片段与必要学习状态。</label><div v-else class="upload-local-note"><Icon name="ShieldCheck" :size="15" />{{ modelPending ? '正在检查模型配置，本次可先保存到本地。' : '当前未配置模型，资料仅在本地解析与关键词索引。' }}</div><div class="modal-actions"><button class="button secondary" @click="modal = null">取消</button><button class="button dark" :disabled="!ready || busy || !selectedFiles.length || (ai.configured && !consent)" @click="startUpload"><Icon name="Upload" :size="16" />添加到学习空间</button></div></AppModal>
    <AppModal :open="modal === 'course'" title="新的学习空间" @close="modal = null"><p class="modal-intro">用课程或学习目标分开管理资料与记录。</p><form @submit.prevent="store.addCourse(newCourse); newCourse = ''; modal = null"><label class="field-label" for="course-name">空间名称</label><input id="course-name" v-model="newCourse" class="form-input" placeholder="为你的学习空间起个名字" maxlength="40" required /><div class="modal-actions"><button type="button" class="button secondary" @click="modal = null">取消</button><button class="button dark" :disabled="!newCourse.trim()">创建空间<Icon name="Plus" :size="16" /></button></div></form></AppModal>
    <AppModal :open="modal === 'plan'" title="规划你的下一步" @close="modal = null"><p class="modal-intro">根据已上传资料，安排适合自己的节奏。</p><label class="field-label" for="goal">这段时间的目标 <small>选填</small></label><input id="goal" v-model="goal" class="form-input" placeholder="记录你的个人学习目标" maxlength="300" /><div class="form-columns"><div><label class="field-label" for="minutes">每天可用时间</label><select id="minutes" v-model.number="dailyMinutes" class="form-input"><option :value="25">25 分钟</option><option :value="45">45 分钟</option><option :value="60">60 分钟</option><option :value="90">90 分钟</option></select></div><div><label class="field-label" for="days">规划天数</label><select id="days" v-model.number="planDays" class="form-input"><option :value="3">未来 3 天</option><option :value="7">未来 7 天</option><option :value="14">未来 14 天</option></select></div></div><div class="info-strip"><Icon name="FileText" :size="17" /><span>使用当前空间的 {{ currentMaterials.length }} 份现行资料。草案可编辑，确认后才会保存。</span></div><div class="modal-actions"><button class="button secondary" @click="createDraft">按规则生成草案</button><button class="button dark" :disabled="!ai.configured || running" @click="aiPlan"><Icon name="Sparkles" :size="16" />让 AI 帮我规划</button></div><p v-if="!ai.configured" class="form-help">连接模型后可使用 AI 规划；现在可以先生成本地规则草案。</p></AppModal>
    <AppModal :open="modal === 'note'" title="留下一点思考" @close="modal = null"><form @submit.prevent="createNote"><label class="field-label" for="note-title">笔记标题</label><input id="note-title" v-model="noteTitle" class="form-input" maxlength="100" placeholder="为这段思考起一个名字" /><label class="field-label" for="note-body">笔记内容</label><textarea id="note-body" v-model="noteBody" class="form-input" rows="8" maxlength="20000" placeholder="记录自己的思考与发现…" required /><div class="modal-actions"><button type="button" class="button secondary" @click="modal = null">取消</button><button class="button dark" :disabled="!noteBody.trim()"><Icon name="Check" :size="16" />保存笔记</button></div></form></AppModal>
    <AppModal :open="modal === 'search'" title="搜索你的资料" @close="modal = null"><label class="inline-search full-search"><Icon name="Search" :size="18" /><input v-model="searchQuery" placeholder="输入资料名称…" aria-label="全局搜索资料" /></label><div v-if="!filteredMaterials.length" class="small-empty">{{ materials.length ? '没有匹配的资料' : '还没有上传资料' }}</div><button v-for="material in filteredMaterials" :key="material.id" class="recent-file" @click="modal = null; openMaterial(material)"><span class="file-icon"><Icon name="FileText" :size="20" /></span><span class="recent-file-name"><strong>{{ material.name }}</strong><small>{{ material.chunkCount }} 个片段</small></span><Icon name="ArrowUpRight" :size="17" /></button></AppModal>
    <AppModal :open="modal === 'help'" title="从资料到行动，只需三步" @close="modal = null"><div class="help-steps"><div><span>01</span><section><h3>带上你的资料</h3><p>创建学习空间，上传自己的文档。平台不预置课程或教学素材。</p></section></div><div><span>02</span><section><h3>找到有依据的理解</h3><p>本地检索资料，或连接模型进行 AI 答疑。点击引用，回到原文查证。</p></section></div><div><span>03</span><section><h3>按自己的节奏向前</h3><p>确认学习计划，完成小任务，留下真实反馈，让下一步更适合自己。</p></section></div></div><button class="button dark full" @click="modal = 'upload'">从第一份资料开始<Icon name="ArrowRight" :size="16" /></button></AppModal>
    <AppModal :open="modal === 'delete'" title="删除这份资料？" @close="modal = null"><p class="modal-intro">{{ deleteTarget?.name }}</p><p class="delete-description">资料文本、索引、关联学习任务、练习和理解验证记录将从当前浏览器删除。已保存笔记会保留，但其中的来源将失效。</p><div class="modal-actions"><button class="button secondary" @click="modal = null">保留资料</button><button class="button danger-button" @click="confirmDelete"><Icon name="Trash2" :size="16" />确认删除</button></div></AppModal>
    <AppModal :open="Boolean(readerMaterial)" :title="readerMaterial?.name || '资料阅读'" wide @close="readerMaterial = null"><div class="reader-toolbar"><span><Icon name="FileText" :size="15" />解析文本 · {{ readerMaterial?.chunkCount }} 个片段</span><button class="text-button green" @click="readerMaterial = null; go('workspace')">带着问题去学习<Icon name="ArrowRight" :size="15" /></button></div><div class="reader-content"><section v-for="chunk in readerChunks" :id="`chunk-${chunk.id}`" :key="chunk.id" class="reader-chunk" :class="{ highlighted: chunk.id === highlightId }"><span class="reader-page">{{ readerMaterial?.type === 'PDF' ? `第 ${chunk.page} 页` : '文档片段' }} · {{ chunk.order + 1 }}</span><p>{{ chunk.text }}</p><button v-if="readerMaterial && !supersededIds.has(readerMaterial.id)" class="text-button" @click="readerMaterial = null; submitPrompt(`请帮助我理解以下资料片段，引用来源 [[${chunk.id}]]，不要超出片段依据：\n${chunk.text.slice(0, 1500)}`)"><Icon name="Sparkles" :size="13" />围绕这个片段提问</button></section></div></AppModal>
  </div>
</template>
