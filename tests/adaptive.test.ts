import { describe, it, expect } from 'vitest'
import { proposeAdjustment, taskSignature } from '../shared/adaptive'
import type { Material, Task, LearningEvent } from '../shared/types'
const materials: Material[] = [{ id:'doc', courseId:'c', name:'用户文档', type:'TXT', size:1, createdAt:'', pages:1, chunkCount:1, indexed:false }]
const task = (overrides: Partial<Task> = {}): Task => ({ id:'t', courseId:'c', title:'阅读用户资料', documentId:'doc', date:'2026-11-01', minutes:45, done:false, createdAt:'', ...overrides })
const feedback = (value = '有点吃力'): LearningEvent => ({ id:'f', courseId:'c', type:'feedback', label:'个人反馈', documentId:'doc', value, createdAt:'' })
describe('反馈驱动的计划调整', () => {
  it('拆短任务、降低每日安排量，并保留总时长', () => {
    const result = proposeAdjustment([task()], materials, feedback(), 45, '2026-11-01')
    expect(result.after).toHaveLength(2)
    expect(result.after.every(t => t.minutes <= 25)).toBe(true)
    expect(new Set(result.after.map(t => t.date)).size).toBe(2)
    expect(result.after.reduce((n,t)=>n+t.minutes,0)).toBe(45)
    expect(result.status).toBe('pending')
    expect(result.feedbackId).toBe('f')
  })
  it('已完成、其他资料和其他空间的任务不进入替换范围', () => {
    const input = [task(), task({id:'done',done:true}), task({id:'other',documentId:'other'}),task({id:'space',courseId:'other'})]
    const result=proposeAdjustment(input,materials,feedback(),90,'2026-11-01')
    expect(result.before.map(t=>t.id)).toEqual(['t'])
    expect(input[0]!.minutes).toBe(45)
  })
  it('自评有把握时延后一天，时长不变', () => {
    const result=proposeAdjustment([task()],materials,feedback('很有把握'),45,'2026-11-01')
    expect(result.after[0]!.date).toBe('2026-11-02')
    expect(result.after[0]!.minutes).toBe(45)
  })
  it('计算范围外已有安排，避免超出每日预算', () => {
    const fixed=task({id:'fixed',documentId:'other',minutes:30})
    const result=proposeAdjustment([task(),fixed],materials,feedback(),45,'2026-11-01')
    for(const date of new Set(result.after.map(t=>t.date))){const sum=result.after.filter(t=>t.date===date).reduce((n,t)=>n+t.minutes,0)+(date===fixed.date?30:0);expect(sum).toBeLessThanOrEqual(45)}
  })
  it('对稳定反馈只修复逾期安排，无变动时不伪造调整', () => {
    expect(()=>proposeAdjustment([task()],materials,feedback('还不错'),45,'2026-11-01')).toThrow('无需调整')
    const result=proposeAdjustment([task({date:'2026-10-30'})],materials,feedback('还不错'),45,'2026-11-01')
    expect(result.after[0]!.date).toBe('2026-11-01')
  })
  it('阻止无计划、删除来源及错误预算', () => {
    expect(()=>proposeAdjustment([],materials,feedback(),45,'2026-11-01')).toThrow('没有未完成任务')
    expect(()=>proposeAdjustment([task()],[],feedback(),45,'2026-11-01')).toThrow('已移除')
    expect(()=>proposeAdjustment([task()],materials,feedback(),0,'2026-11-01')).toThrow('预算')
  })
  it('计划签名识别状态变动，不受读取顺序影响', () => {
    const a=task();const b=task({id:'b'})
    expect(taskSignature([a,b])).toBe(taskSignature([b,a]))
    expect(taskSignature([a])).not.toBe(taskSignature([{...a,done:true}]))
  })
})
