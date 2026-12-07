import { z } from 'zod'
import type { Chunk, Material } from './types'
import { handwritingSchema, learningObservationSchema, nextActivitySchema, resolveNextActivity, type HandwrittenStep } from './lab-observation'

export const LAB_LIMITS = { decisions: 3, candidates: 6, quotes: 2600 } as const
export const LAB_TARGETS = {
  queue: { label: '循环队列', query: '循环队列 预留空位 front rear 数组长度 初始状态 判满 判空 入队 出队' },
  binary: { label: '二分查找', query: '二分查找 有序数组 闭区间 左边界 右边界 中点 目标值' }
} as const

export const labKindSchema = z.enum(['queue', 'binary'])
export type LabKind = z.infer<typeof labKindSchema>
const text = (max: number) => z.string().trim().min(1).max(max)
const index = z.number().int().min(0).max(15)
const sourceId = text(100)
export const labSourceSchema = z.object({
  id: sourceId, name: text(200), page: z.number().int().positive(), heading: text(200).optional(),
  quote: text(LAB_LIMITS.quotes)
}).strict()
export type LabSource = z.infer<typeof labSourceSchema>

const queue = z.object({
  kind: z.literal('queue'), size: z.number().int().min(3).max(16), front: index, rear: index,
  operation: z.enum(['enqueue', 'dequeue'])
}).strict()
const binary = z.object({
  kind: z.literal('binary'), values: z.array(z.number().int().min(-9999).max(9999)).min(2).max(16),
  left: index, right: index, target: z.number().int().min(-9999).max(9999)
}).strict()
export const labConfigSchema = z.discriminatedUnion('kind', [queue, binary])
export type LabConfig = z.infer<typeof labConfigSchema>
export const labPredictionSchema = z.object({
  status: z.enum(['changed', 'blocked', 'found', 'narrowed', 'exhausted']),
  first: z.number().int().min(0).max(16),
  second: z.number().int().min(-1).max(15)
}).strict()
export type LabPrediction = z.infer<typeof labPredictionSchema>

export function labConfigIsExecutable(config: LabConfig) {
  if (config.kind === 'queue') return config.front < config.size && config.rear < config.size
  return config.left <= config.right && config.right < config.values.length &&
    config.values.every((value, i) => i === 0 || value > config.values[i - 1]!)
}

export function executeLab(config: LabConfig): LabPrediction {
  if (!labConfigIsExecutable(config)) throw new Error('实验配置超出执行器支持范围。')
  if (config.kind === 'queue') {
    const { size, front, rear, operation } = config
    const enqueue = operation === 'enqueue'
    const blocked = enqueue ? (rear + 1) % size === front : front === rear
    return {
      status: blocked ? 'blocked' : 'changed',
      first: !blocked && !enqueue ? (front + 1) % size : front,
      second: !blocked && enqueue ? (rear + 1) % size : rear
    }
  }
  const mid = Math.floor((config.left + config.right) / 2)
  const value = config.values[mid]!
  if (config.target === value) return { status: 'found', first: config.left, second: config.right }
  const first = config.target > value ? mid + 1 : config.left
  const second = config.target < value ? mid - 1 : config.right
  return { status: first > second ? 'exhausted' : 'narrowed', first, second }
}

export function makeLabVariant(config: LabConfig): LabConfig {
  if (config.kind === 'queue') {
    const rear = config.operation === 'enqueue'
      ? ((config.rear + 1) % config.size === config.front ? (config.front + 1) % config.size : (config.front + config.size - 1) % config.size)
      : (config.front === config.rear ? (config.front + 1) % config.size : config.front)
    return { ...config, rear }
  }
  const mid = Math.floor((config.left + config.right) / 2)
  const pivot = config.values[mid]!
  return { ...config, target: config.target !== pivot ? pivot : pivot + (pivot < 9999 ? 1 : -1) }
}

const experimentProposal = z.object({ config: labConfigSchema, evidenceIds: z.array(sourceId).min(1).max(3), reason: text(260) }).strict()
export const labProposalSchemas = {
  queue: experimentProposal.extend({ config: queue }),
  binary: experimentProposal.extend({ config: binary })
}
export const labTools = {
  proposeExperiment: experimentProposal,
  reportMissingMaterial: z.object({ reason: text(260) }).strict(),
  searchLabSource: z.object({ query: text(250), reason: text(260) }).strict(),
  askLearner: z.object({ question: text(280), reason: text(260) }).strict(),
  reviewLabSource: z.object({ evidenceId: sourceId, reason: text(260) }).strict(),
  offerRetest: z.object({ reason: text(260) }).strict(),
  recommendActivity: nextActivitySchema,
  finishLab: z.object({ reason: text(260) }).strict()
}

const call = <Name extends keyof typeof labTools>(name: Name) => z.object({
  id: text(200), name: z.literal(name), input: labTools[name]
}).strict()
export const labDecisionSchema = z.discriminatedUnion('name', [
  call('proposeExperiment'), call('reportMissingMaterial'), call('searchLabSource'),
  call('askLearner'), call('reviewLabSource'), call('offerRetest'), call('finishLab'), call('recommendActivity')
])
export type LabDecision = z.infer<typeof labDecisionSchema>
export type LabTrace = Exclude<LabDecision, { name: 'proposeExperiment' | 'reportMissingMaterial' | 'recommendActivity' }> & {
  model: string
  elapsedMs: number
  matches?: number
  retrievalNotes?: string[]
  outcome?: 'completed' | 'failed' | 'stopped'
}

export interface LabAttempt {
  config: LabConfig
  prediction?: LabPrediction
  explanation?: string
  actual?: LabPrediction
  submittedAt?: string
  answers: Array<{ question: string; response: string }>
  trace: LabTrace[]
  reviewed: string[]
  consultedSource?: boolean
  handwriting?: HandwrittenStep[]
  search?: z.infer<typeof labSearchSchema>
}
export interface LabSession {
  id: string
  courseId: string
  materialId: string
  title: string
  setup: { model: string; callId: string; reason: string }
  sources: LabSource[]
  attempts: LabAttempt[]
  updatedAt: string
  revision: number
}

const labSearchSchema = z.object({
  call: call('searchLabSource'),
  sources: z.array(labSourceSchema).max(LAB_LIMITS.candidates),
  elapsedMs: z.number().int().nonnegative(),
  notes: z.array(z.string().max(150)).max(4)
}).strict()
export const labRequestSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('prepare'), kind: labKindSchema,
    sources: z.array(labSourceSchema).min(1).max(LAB_LIMITS.candidates)
  }).strict(),
  z.object({
    mode: z.literal('recommend'), observations: z.array(learningObservationSchema).min(1).max(12)
  }).strict(),
  z.object({
    mode: z.literal('guide'), config: labConfigSchema, prediction: labPredictionSchema,
    explanation: z.string().trim().max(600), sources: z.array(labSourceSchema).min(1).max(LAB_LIMITS.candidates),
    answers: z.array(z.object({ question: text(280), response: text(600) }).strict()).max(LAB_LIMITS.decisions),
    decisions: z.number().int().min(0).max(LAB_LIMITS.decisions - 1),
    allowRetest: z.boolean(), reviewed: z.array(sourceId).max(LAB_LIMITS.candidates),
    consultedSource: z.boolean(),
    handwriting: handwritingSchema.optional(),
    search: labSearchSchema.optional()
  }).strict()
])
export type LabRequest = z.infer<typeof labRequestSchema>

export function validateLabDecision(raw: unknown, request: LabRequest): LabDecision {
  const decision = labDecisionSchema.parse(raw)
  if (request.mode === 'prepare') {
    if (decision.name === 'reportMissingMaterial') return decision
    if (decision.name === 'proposeExperiment' && decision.input.config.kind === request.kind &&
      labConfigIsExecutable(decision.input.config) &&
      new Set(decision.input.evidenceIds).size === decision.input.evidenceIds.length &&
      decision.input.evidenceIds.every(id => request.sources.some(source => source.id === id))) return decision
  } else if (request.mode === 'recommend') {
    if (decision.name === 'recommendActivity') {
      resolveNextActivity(decision.input, request.observations)
      return decision
    }
  } else {
    if (decision.name === 'searchLabSource' && !request.search && request.decisions < LAB_LIMITS.decisions - 1) return decision
    if (decision.name === 'askLearner' && request.decisions < LAB_LIMITS.decisions - 1 &&
      !request.answers.some(answer => answer.question === decision.input.question)) return decision
    if (decision.name === 'reviewLabSource' && request.decisions < LAB_LIMITS.decisions - 1 &&
      !request.reviewed.includes(decision.input.evidenceId) &&
      [...request.sources, ...(request.search?.sources ?? [])].some(source => source.id === decision.input.evidenceId)) return decision
    if (decision.name === 'offerRetest' && request.allowRetest) return decision
    if (decision.name === 'finishLab') return decision
  }
  throw new Error('工具决策未通过实验范围或证据校验，请重试。')
}

export function labSource(chunk: Chunk, material: Material): LabSource {
  return {
    id: chunk.id, name: material.name.slice(0, 200), page: chunk.page,
    heading: chunk.heading?.trim().slice(0, 200) || undefined,
    quote: chunk.text.trim().slice(0, LAB_LIMITS.quotes)
  }
}
