import type { PlanAdjustment } from '../../shared/types'
import { proposeAdjustment, taskSignature } from '../../shared/adaptive'
import { today, uid } from '../../shared/learning'
import { db } from '../lib/database'
import type { LearningStore } from './useLearning'

export function useAdaptive(store: LearningStore) {
  const adjustments = ref<PlanAdjustment[]>([])
  const working = ref(false)
  const notice = ref('')
  const pending = computed(() => adjustments.value.find(r => r.status === 'pending'))
  async function load() {
    const id = store.courseId.value
    const items = await db.adjustments.where('courseId').equals(id).toArray()
    if (id === store.courseId.value) adjustments.value = items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  async function guard(action: () => Promise<void>) {
    if (working.value) return
    working.value = true; notice.value = ''
    try { await action() } catch (error) { notice.value = error instanceof Error ? error.message : '操作失败，请重试' }
    finally { working.value = false; await load(); await store.refresh() }
  }
  async function propose() {
    await guard(async () => {
      const id = store.courseId.value
      const tasks = await db.tasks.where('courseId').equals(id).toArray()
      const materials = await db.materials.where('courseId').equals(id).toArray()
      const feedback = (await db.events.where('courseId').equals(id).toArray()).filter(e => e.type === 'feedback').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      if (!feedback) throw new Error('先记录一次学习反馈，系统才有调整依据')
      if (adjustments.value.some(r => r.feedbackId === feedback.id && r.status === 'applied')) throw new Error('这条反馈已用于调整，请记录新的学习反馈')
      const revision = proposeAdjustment(tasks, materials, feedback, store.dailyMinutes.value, today())
      if (id !== store.courseId.value) return
      await db.transaction('rw', db.adjustments, async () => {
        await db.adjustments.where('courseId').equals(id).and(r => r.status === 'pending').modify({ status: 'dismissed' })
        await db.adjustments.add(revision)
      })
    })
  }
  async function apply(revision: PlanAdjustment) {
    await guard(async () => {
      await db.transaction('rw', [db.tasks, db.events, db.materials, db.adjustments], async () => {
        const saved = await db.adjustments.get(revision.id)
        if (!saved || saved.status !== 'pending' || saved.courseId !== store.courseId.value) throw new Error('这份建议已失效，请重新生成')
        const current = await db.tasks.where('courseId').equals(saved.courseId).toArray()
        if (taskSignature(current) !== saved.signature || saved.budget !== store.dailyMinutes.value || saved.after.some(t => t.date < today())) throw new Error('计划、日期或时间预算已有变化，请重新生成建议')
        const materials = await db.materials.where('courseId').equals(saved.courseId).primaryKeys()
        if (saved.after.some(t => !t.documentId || !materials.includes(t.documentId))) throw new Error('关联资料已删除，请重新生成建议')
        await db.tasks.bulkDelete(saved.before.map(t => t.id))
        await db.tasks.bulkPut(saved.after)
        const after = await db.tasks.where('courseId').equals(saved.courseId).toArray()
        await db.adjustments.update(saved.id, { status: 'applied', appliedAt: new Date().toISOString(), appliedSignature: taskSignature(after) })
        await db.events.add({ id: uid(), courseId: saved.courseId, type: 'adjustment', label: '确认学习计划调整', value: saved.reason, documentId: saved.documentId, createdAt: new Date().toISOString() })
      })
      store.notify('计划已更新，调整依据与历史已保存')
    })
  }
  async function undo(revision: PlanAdjustment) {
    await guard(async () => {
      await db.transaction('rw', [db.tasks, db.events, db.materials, db.adjustments], async () => {
        const saved = await db.adjustments.get(revision.id)
        if (!saved || saved.status !== 'applied' || saved.courseId !== store.courseId.value) throw new Error('当前记录不能撤销')
        const current = await db.tasks.where('courseId').equals(saved.courseId).toArray()
        if (taskSignature(current) !== saved.appliedSignature) throw new Error('调整后任务已发生变化，为避免覆盖学习进度，无法直接撤销')
        const materials = await db.materials.where('courseId').equals(saved.courseId).primaryKeys()
        if (saved.before.some(t => !t.documentId || !materials.includes(t.documentId))) throw new Error('来源资料已删除，无法恢复原任务')
        await db.tasks.bulkDelete(saved.after.map(t => t.id)); await db.tasks.bulkPut(saved.before)
        await db.adjustments.update(saved.id, { status: 'undone' })
        await db.events.add({ id: uid(), courseId: saved.courseId, type: 'adjustment', label: '撤销学习计划调整', value: '已恢复确认前的任务安排', createdAt: new Date().toISOString() })
      })
      store.notify('已恢复调整前的计划')
    })
  }
  async function dismiss(revision: PlanAdjustment) {
    await guard(async () => {
      await db.transaction('rw', db.adjustments, async () => {
        const saved = await db.adjustments.get(revision.id)
        if (!saved || saved.courseId !== store.courseId.value || saved.status !== 'pending') throw new Error('该建议已处理')
        await db.adjustments.update(saved.id, { status: 'dismissed' })
      })
    })
  }
  watch(store.courseId, () => { notice.value = ''; adjustments.value = []; load() })
  onMounted(load)
  return { adjustments, pending, working, notice, load, propose, apply, undo, dismiss }
}
