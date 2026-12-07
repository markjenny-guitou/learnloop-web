export interface Course { id: string; name: string; createdAt: string; dailyMinutes?: number; planDays?: number; goal?: string }
export interface Material { id: string; courseId: string; name: string; type: string; size: number; createdAt: string; pages: number; chunkCount: number; indexed: boolean }
export interface Chunk { id: string; documentId: string; courseId: string; text: string; page: number; order: number; heading?: string; vector?: number[]; embeddingModel?: string }
export interface Task { id: string; courseId: string; title: string; documentId?: string; minutes: number; date: string; done: boolean; createdAt: string }
export interface Note { id: string; courseId: string; title: string; body: string; sources: string[]; createdAt: string }
export interface LearningEvent { id: string; courseId: string; type: 'feedback' | 'task' | 'focus' | 'adjustment'; label: string; value?: string; minutes?: number; documentId?: string; quizId?: string; createdAt: string }
export interface PlanAdjustment { id: string; courseId: string; feedbackId: string; feedbackLabel: string; documentId?: string; reason: string; rules: string[]; budget: number; signature: string; before: Task[]; after: Task[]; status: 'pending' | 'applied' | 'dismissed' | 'undone'; createdAt: string; appliedSignature?: string; appliedAt?: string }
export interface Trace { id: string; label: string; detail: string; state: 'running' | 'done' | 'error' }
export interface Message { id: string; role: 'user' | 'assistant'; text: string; sources: Chunk[]; traces: Trace[]; status: 'running' | 'done' | 'error' | 'cancelled' }
export interface AIConfig { configured: boolean; model: string; embeddingModel: string; provider?: string; rerankModel?: string; visionModel?: string }
export interface AIConnectionCheck { checkedAt: string; results: Array<{ capability: 'tools' | 'embedding'; ok: boolean; message: string }> }
export type View = 'overview' | 'materials' | 'workspace' | 'plan' | 'review' | 'notes' | 'settings' | 'quiz' | 'research' | 'lab'
