import type { LearningEvent, Material, PlanAdjustment, Task } from './types'
import { localDate, uid } from './learning'

export function taskSignature(tasks: Task[]): string {
  return JSON.stringify([...tasks].sort((a, b) => a.id.localeCompare(b.id)).map(t => [t.id, t.courseId, t.documentId, t.title, t.date, t.minutes, t.done]))
}
function addDays(day: string, days: number) {
  const date = new Date(`${day}T12:00:00`); date.setDate(date.getDate() + days); return localDate(date)
}

/** Explicit self-report rules, not a claim about knowledge mastery or a model decision. */
export function proposeAdjustment(tasks: Task[], materials: Material[], feedback: LearningEvent, budget: number, day: string): PlanAdjustment {
  if (feedback.type !== 'feedback' || !['有点吃力', '还不错', '很有把握'].includes(feedback.value ?? '')) throw new Error('请选择一条有效的学习反馈')
  if (!Number.isInteger(budget) || budget < 10 || budget > 180) throw new Error('每日预算需在 10–180 分钟之间')
  const courseId = feedback.courseId
  const available = new Set(materials.filter(m => m.courseId === courseId).map(m => m.id))
  if (feedback.documentId && !available.has(feedback.documentId)) throw new Error('反馈来源资料已移除，请重新选择资料并反馈')
  const before = tasks.filter(t => t.courseId === courseId && !t.done && t.documentId && available.has(t.documentId) && (!feedback.documentId || t.documentId === feedback.documentId))
  if (!before.length) throw new Error('当前反馈范围内没有未完成任务。请先创建学习计划，或选择其他资料')
  if (before.length > 100) throw new Error('本次待调整任务较多，请先限定一份资料')
  const hard = feedback.value === '有点吃力'
  const confident = feedback.value === '很有把握'
  const dailyCap = hard ? Math.max(10, Math.floor(budget * 0.7)) : budget
  const segmentCap = hard ? Math.min(25, dailyCap) : budget
  const ids = new Set(before.map(t => t.id))
  const occupied: Record<string, number> = {}
  const assigned: Record<string, number> = {}
  for (const t of tasks.filter(t => t.courseId === courseId && !ids.has(t.id))) occupied[t.date] = (occupied[t.date] ?? 0) + t.minutes
  const after: Task[] = []
  for (const task of [...before].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    if (!Number.isInteger(task.minutes) || task.minutes < 5) throw new Error('现有任务时长无效，请先修正计划')
    const count = Math.ceil(task.minutes / segmentCap)
    let date = task.date < day ? day : task.date
    if (confident) date = addDays(date, 1)
    for (let i = 0; i < count; i++) {
      const minutes = Math.floor(task.minutes / count) + (i < task.minutes % count ? 1 : 0)
      let placed = false
      for (let n = 0; n < 90; n++) {
        if ((occupied[date] ?? 0) + (assigned[date] ?? 0) + minutes <= budget && (assigned[date] ?? 0) + minutes <= dailyCap) { placed = true; break }
        date = addDays(date, 1)
      }
      if (!placed || after.length >= 200) throw new Error('未来安排过满，请减少任务或提高可用时间后再调整')
      assigned[date] = (assigned[date] ?? 0) + minutes
      after.push({ ...task, id: i === 0 ? task.id : uid(), date, minutes, title: count > 1 ? `${task.title.slice(0, 130)} · 分段 ${i + 1}/${count}` : task.title })
    }
  }
  if (taskSignature(before) === taskSignature(after)) throw new Error('当前节奏已符合这条反馈，无需调整。你可以保留现有安排')
  return {
    id: uid(), courseId, feedbackId: feedback.id, feedbackLabel: `${feedback.value} · ${feedback.label}`, documentId: feedback.documentId,
    reason: hard ? '你反馈学习有些吃力：将长任务拆小，并减少该范围每天的安排量，把剩余任务顺延。' : confident ? '根据你的自评，将未完成任务延后一天，留出间隔回顾时间；这不代表系统认定已掌握。' : '保持原任务量，把逾期任务重新安排到今天及之后的空闲日期。',
    rules: [hard ? `单次任务最多 ${segmentCap} 分钟，反馈范围每日最多 ${dailyCap} 分钟` : confident ? '未完成任务延后至少一天，不据此推断知识掌握率' : '保持当前节奏，优先处理逾期任务', '保留已完成任务和范围外任务', `计算已有安排，每天总量不超过 ${budget} 分钟`, '保留原总时长，不新增教学内容'],
    budget, signature: taskSignature(tasks.filter(t => t.courseId === courseId)), before, after, status: 'pending', createdAt: new Date().toISOString()
  }
}
