import { z } from 'zod'

export const checkpointKeys = ['length', 'front', 'rear', 'allowed', 'mid', 'comparison', 'left', 'right'] as const
export const handwrittenStepSchema = z.object({
  key: z.enum(checkpointKeys),
  value: z.number().int().min(-1).max(16),
  transcription: z.string().trim().min(1).max(280)
}).strict()
export const handwritingSchema = z.array(handwrittenStepSchema).min(1).max(4)
  .refine(rows => new Set(rows.map(row => row.key)).size === rows.length)
export type HandwrittenStep = z.infer<typeof handwrittenStepSchema>

export const learningObservationSchema = z.object({
  id: z.string().min(1).max(240),
  kind: z.enum(['queue', 'binary']),
  activity: z.enum(['experiment', 'retest', 'quiz']),
  result: z.enum(['match', 'difference', 'partial']),
  assistance: z.enum(['source', 'unrecorded', 'none-on-page']),
  handwrittenDifference: z.boolean()
}).strict()
export type LearningObservation = z.infer<typeof learningObservationSchema>
export const nextActivitySchema = z.object({
  action: z.enum(['review', 'retest', 'explain']),
  observationIds: z.array(z.string().max(240)).min(1).max(3),
  reason: z.string().trim().min(1).max(260)
}).strict()
export type NextActivity = z.infer<typeof nextActivitySchema>
export function resolveNextActivity(raw: unknown, observations: LearningObservation[]) {
  const next = nextActivitySchema.parse(raw)
  if (new Set(next.observationIds).size !== next.observationIds.length ||
    next.observationIds.some(id => !observations.some(item => item.id === id))) throw new Error('建议引用了当前范围外的学习记录。')
  return next
}
