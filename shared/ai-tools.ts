import { z } from 'zod'

export const planTaskSchema = z.object({
  title: z.string().min(1).max(160),
  documentId: z.string().max(100),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  minutes: z.number().int().min(5).max(180)
})
export const toolSchemas = {
  searchMaterials: z.object({ query: z.string().min(1).max(1000) }),
  getLearningState: z.object({}),
  getPracticeResults: z.object({}),
  getLearningEvidence: z.object({}),
  proposeTargetedPractice: z.object({ sessionId: z.string().min(1).max(100), questionIds: z.array(z.string().min(1).max(100)).min(1).max(5), reason: z.string().min(5).max(600) }),
  proposeStudyPlan: z.object({ reason: z.string().max(1000), tasks: z.array(planTaskSchema).min(1).max(30) })
}
