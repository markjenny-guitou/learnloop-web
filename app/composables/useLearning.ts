import type { AIConfig, Course, Material, Task, Note, LearningEvent, Chunk } from '../../shared/types'
import { uid, today, makeLocalPlan, validateDraft } from '../../shared/learning'
import { db, removeMaterial } from '../lib/database'
import { importMaterial, indexMaterial } from '../lib/materials'
import type { FollowUp } from '../../shared/investigation'
import type { LabMaterialVersion } from '../../shared/lab-evidence'

export const MAX_UPLOAD_FILES = 8
interface UploadResult {
  file: File
  state: 'saved' | 'local' | 'failed'
  message: string
}

export function useLearning() {
  const ready = ref(false)
  const courses = ref<Course[]>([])
  const courseId = ref('')
  const materials = ref<Material[]>([])
  const materialVersions = ref<LabMaterialVersion[]>([])
  const supersededIds = computed(() => new Set(materialVersions.value.map(link => link.previousId)))
  const currentMaterials = computed(() => materials.value.filter(material => !supersededIds.value.has(material.id)))
  const tasks = ref<Task[]>([])
  const notes = ref<Note[]>([])
  const events = ref<LearningEvent[]>([])
  const ai = ref<AIConfig>({ configured: false, model: '', embeddingModel: '' })
  const modelPending = ref(true)
  const uploadResults = shallowRef<UploadResult[]>([])
  const status = ref('')
  const busy = ref(false)
  const error = ref('')
  const toast = ref('')
  const dailyMinutes = ref(45)
  const planDays = ref(7)
  const goal = ref('')
  const draft = ref<Array<{ title: string; documentId?: string; date: string; minutes: number }>>([])
  const draftReason = ref('')
  const practiceProposal = ref<FollowUp>()
  watch(courseId,()=>{practiceProposal.value=undefined})
  let toastTimer: ReturnType<typeof setTimeout>
  let refreshVersion = 0
  let loadingPreferences = false
  let modelRequest: AbortController | undefined

  function setModelConfig(config: AIConfig) {
    modelRequest?.abort()
    modelRequest = undefined
    ai.value = config
    modelPending.value = false
  }

  async function loadModelConfig() {
    const request = new AbortController()
    modelRequest = request
    try {
      const config = await $fetch<AIConfig>('/api/ai/status', { signal: request.signal, timeout: 5000, retry: 0 })
      if (modelRequest === request) ai.value = config
    } catch { /* Local features remain available if the model status request fails. */ }
    finally {
      if (modelRequest === request) {
        modelRequest = undefined
        modelPending.value = false
      }
    }
  }
  onBeforeUnmount(() => { modelRequest?.abort(); clearTimeout(toastTimer) })

  async function loadPreferences() {
    loadingPreferences = true
    const preferences = courses.value.find(c => c.id === courseId.value)
    dailyMinutes.value = preferences?.dailyMinutes ?? 45
    planDays.value = preferences?.planDays ?? 7
    goal.value = preferences?.goal ?? ''
    await nextTick()
    loadingPreferences = false
  }
  watch([dailyMinutes, planDays, goal], async () => {
    if (loadingPreferences || !ready.value || !courseId.value) return
    const id = courseId.value
    const settings = { dailyMinutes: dailyMinutes.value, planDays: planDays.value, goal: goal.value }
    try { await db.courses.update(id, settings); const item = courses.value.find(c => c.id === id); if (item) Object.assign(item, settings) }
    catch { error.value = '学习偏好保存失败，请检查本地存储。' }
  })

  function notify(message: string) { toast.value = message; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.value = '' }, 4500) }
  const course = computed(() => courses.value.find(c => c.id === courseId.value))
  const completed = computed(() => tasks.value.filter(t => t.done).length)
  const todayTasks = computed(() => tasks.value.filter(t => t.date === today()))
  const focusMinutes = computed(() => events.value.filter(e => e.type === 'focus').reduce((sum, e) => sum + (e.minutes ?? 0), 0))

  async function refresh() {
    const version = ++refreshVersion
    const id = courseId.value
    const result = await Promise.all([db.materials.where('courseId').equals(id).toArray(), db.tasks.where('courseId').equals(id).toArray(), db.notes.where('courseId').equals(id).toArray(), db.events.where('courseId').equals(id).toArray(), db.labMaterialVersions.where('courseId').equals(id).toArray()])
    if (version !== refreshVersion) return
    materials.value = result[0].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    tasks.value = result[1].sort((a, b) => a.date.localeCompare(b.date))
    notes.value = result[2].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    events.value = result[3].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    materialVersions.value = result[4]
  }
  async function initialize() {
    try {
      courses.value = await db.courses.toArray()
      if (!courses.value.length) {
        const initial = { id: uid(), name: '我的学习空间', createdAt: new Date().toISOString() }
        await db.courses.add(initial); courses.value = [initial]
      }
      const saved = localStorage.getItem('learnloop-course')
      courseId.value = courses.value.find(c => c.id === saved)?.id ?? courses.value[0]!.id
      await loadPreferences()
      await refresh()
      ready.value = true
      void loadModelConfig()
    } catch { error.value = '无法打开浏览器本地存储。请检查浏览器设置或退出隐私模式后重试。' }
  }
  async function switchCourse(id: string) {
    if (busy.value) { notify('请等待当前资料处理完成。'); return }
    if (!courses.value.some(c => c.id === id)) return
    courseId.value = id; localStorage.setItem('learnloop-course', id)
    uploadResults.value = []
    draft.value = []; await loadPreferences(); await refresh()
  }
  async function addCourse(name: string) {
    if (!name.trim()) return
    const item = { id: uid(), name: name.trim().slice(0, 40), createdAt: new Date().toISOString() }
    await db.courses.add(item); courses.value.push(item); await switchCourse(item.id); notify('新的学习空间已创建')
  }
  async function upload(files: File[], cloudAuthorized = false) {
    if (busy.value || !ready.value || !files.length) return
    if (files.length > MAX_UPLOAD_FILES) { error.value = `一次最多添加 ${MAX_UPLOAD_FILES} 份资料，请分批上传。`; return }
    busy.value = true; error.value = ''
    const id = courseId.value
    const model = cloudAuthorized && ai.value.configured ? ai.value.embeddingModel : ''
    const results: UploadResult[] = []
    uploadResults.value = []
    try {
      for (const [index, file] of files.entries()) {
        const report = (text: string) => { status.value = `${index + 1}/${files.length} · ${file.name} · ${text}` }
        let material
        try { material = await importMaterial(file, id, report) }
        catch (cause) {
          results.push({ file, state: 'failed', message: cause instanceof Error ? cause.message : '导入失败。' })
          continue
        }
        if (model) {
          try { await indexMaterial(material, model, report) }
          catch {
            results.push({ file, state: 'local', message: '已保存，语义索引未完成。可在资料列表重建索引。' })
            error.value = '资料已保存。语义索引建立失败，当前仍可使用关键词检索，可稍后重新索引。'
            continue
          }
        }
        results.push({ file, state: 'saved', message: model ? '已添加并建立语义索引' : '已添加到本地资料' })
      }
      uploadResults.value = results
      await refresh()
      const failed = results.filter(item => item.state === 'failed').length
      if (failed) error.value = `已添加 ${results.length - failed} 份，${failed} 份导入失败。请在「我的资料」查看原因。`
      else notify('资料已添加到你的学习空间')
    } catch { error.value = '无法刷新资料列表，请重新打开「我的资料」。' }
    finally { busy.value = false; status.value = '' }
  }
  async function reindex(material: Material) {
    if (busy.value || !ai.value.configured) { notify('请先配置模型服务'); return }
    busy.value = true
    try { await indexMaterial(material, ai.value.embeddingModel, text => { status.value = text }); await refresh(); notify('语义索引已更新') }
    catch { error.value = '语义索引失败，请检查模型配置与网络。' }
    finally { busy.value = false; status.value = '' }
  }
  async function deleteMaterial(id: string) { await removeMaterial(id); draft.value = []; await refresh(); notify('资料与关联索引、任务已删除') }
  async function toggleTask(task: Task) {
    await db.transaction('rw', [db.tasks, db.events], async () => {
      await db.tasks.update(task.id, { done: !task.done })
      await db.events.add({ id: uid(), courseId: task.courseId, type: 'task', label: task.title, value: task.done ? '重新打开任务' : '完成任务', createdAt: new Date().toISOString() })
    }); await refresh()
  }
  function localDraft() {
    draft.value = makeLocalPlan(currentMaterials.value, dailyMinutes.value, planDays.value)
    draftReason.value = '按资料轮换、每日可用时间和规划天数生成。本地规则草案，未调用 AI。'
  }
  async function acceptDraft() {
    if (!validateDraft(draft.value, currentMaterials.value, dailyMinutes.value)) { notify('请检查现行资料、日期与每日时间预算'); return }
    const existing = tasks.value.filter(t => !t.done)
    for (const date of new Set(draft.value.map(t => t.date))) {
      const total = [...existing.filter(t => t.date === date), ...draft.value.filter(t => t.date === date)].reduce((sum, t) => sum + t.minutes, 0)
      if (total > dailyMinutes.value) { notify(`${date} 已有任务，加入后超出每日预算。请先调整或删除已有任务。`); return }
    }
    await db.tasks.bulkAdd(draft.value.map(t => ({ ...t, id: uid(), courseId: courseId.value, done: false, createdAt: new Date().toISOString() })))
    draft.value = []; await refresh(); notify('学习计划已保存')
  }
  async function removeTask(id: string) { await db.tasks.delete(id); await refresh() }
  async function feedback(value: string, text = '', documentId?: string) {
    if (documentId && !materials.value.some(m => m.id === documentId)) throw new Error('反馈关联的资料不存在')
    await db.events.add({ id: uid(), courseId: courseId.value, type: 'feedback', label: text.trim() || '本次学习感受', value, documentId: documentId || undefined, createdAt: new Date().toISOString() }); await refresh(); notify('反馈已记录，可用于下次调整计划')
  }
  async function saveNote(title: string, body: string, sources: string[] = []) {
    if (!body.trim()) return
    await db.notes.add({ id: uid(), courseId: courseId.value, title: title.trim() || '学习笔记', body, sources, createdAt: new Date().toISOString() }); await refresh(); notify('笔记已保存')
  }
  async function deleteNote(id: string) { await db.notes.delete(id); await refresh(); notify('笔记已删除') }
  async function getChunks(includeSuperseded = false): Promise<Chunk[]> {
    const id = courseId.value
    return db.transaction('r', [db.chunks, db.labMaterialVersions], async () => {
      const chunks = await db.chunks.where('courseId').equals(id).toArray()
      if (includeSuperseded) return chunks
      const versions = await db.labMaterialVersions.where('courseId').equals(id).toArray()
      const old = new Set(versions.map(version => version.previousId))
      return chunks.filter(chunk => !old.has(chunk.documentId))
    })
  }
  async function recordFocus(minutes: number, id: string) {
    await db.events.add({ id: uid(), courseId: id, type: 'focus', label: '完成一次专注', minutes, createdAt: new Date().toISOString() }); await refresh(); notify('本次专注已记录')
  }
  return { ready, courses, courseId, course, materials, materialVersions, supersededIds, currentMaterials, tasks, notes, events, ai, modelPending, setModelConfig, busy, status, error, toast, uploadResults, dailyMinutes, planDays, goal, draft, draftReason, practiceProposal, completed, todayTasks, focusMinutes, initialize, refresh, switchCourse, addCourse, upload, reindex, deleteMaterial, toggleTask, localDraft, acceptDraft, removeTask, feedback, saveNote, deleteNote, getChunks, recordFocus, notify }
}
export type LearningStore = ReturnType<typeof useLearning>
