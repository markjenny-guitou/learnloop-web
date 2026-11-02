import type { SearchReport } from './retrieval'
export interface RetrievalCase { id: string; courseId: string; query: string; expectedIds: string[]; createdAt: string; run?: { createdAt: string; corpusSignature: string; rows: Array<{ name: string; report: SearchReport; hit: number; recall: number; reciprocalRank: number; error?: string }> } }
