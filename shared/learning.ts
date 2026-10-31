import type { Chunk, Material, Task } from './types'

export const today = () => localDate(new Date())
export function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
export const uid = () => crypto.randomUUID()

export function splitText(text: string, max = 1200, overlap = 160): string[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim()
  const result: string[] = []
  let start = 0
  while (start < normalized.length) {
    let end = Math.min(start + max, normalized.length)
    if (end < normalized.length) {
      const boundary = normalized.lastIndexOf('\n', end)
      if (boundary > start + max / 2) end = boundary
    }
    const part = normalized.slice(start, end).trim()
    if (part) result.push(part)
    if (end === normalized.length) break
    start = Math.max(start + 1, end - overlap)
  }
  return result
}

function terms(text: string): string[] {
  const normalized = text.toLowerCase()
  const words: string[] = normalized.match(/[a-z0-9_]+/g) ?? []
  const sequences = normalized.match(/[\u4e00-\u9fff]+/g) ?? []
  for (const sequence of sequences) {
    if (sequence.length === 1) words.push(sequence)
    else for (let i = 0; i < sequence.length - 1; i++) words.push(sequence.slice(i, i + 2))
  }
  return [...new Set(words)]
}

export function cosine(a: number[], b: number[]) {
  if (a.length !== b.length || !a.length) return 0
  let dot = 0; let na = 0; let nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; na += a[i]! ** 2; nb += b[i]! ** 2 }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

export function retrieve(chunks: Chunk[], query: string, vector?: number[], embeddingModel?: string, limit = 6): Chunk[] {
  const tokens = terms(query)
  const lexical = chunks.map(chunk => {
    const body = chunk.text.toLowerCase()
    const hits = tokens.reduce((sum, token) => sum + (body.includes(token) ? 1 : 0), 0)
    return { chunk, score: hits / Math.max(1, tokens.length) }
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 12)
  const semantic = vector ? chunks.filter(c => c.vector && c.embeddingModel === embeddingModel)
    .map(chunk => ({ chunk, score: cosine(chunk.vector!, vector) }))
    .filter(x => x.score > 0.3).sort((a, b) => b.score - a.score).slice(0, 12) : []
  const fused = new Map<string, { chunk: Chunk; score: number }>()
  for (const list of [lexical, semantic]) list.forEach(({ chunk }, rank) => {
    const entry = fused.get(chunk.id) ?? { chunk, score: 0 }
    entry.score += 1 / (60 + rank + 1)
    fused.set(chunk.id, entry)
  })
  return [...fused.values()].sort((a, b) => b.score - a.score).slice(0, limit).map(x => x.chunk)
}

export function makeLocalPlan(materials: Material[], minutes: number, days: number): Omit<Task, 'id' | 'courseId' | 'done' | 'createdAt'>[] {
  if (!materials.length || !Number.isFinite(minutes) || minutes < 10 || !Number.isFinite(days) || days < 1) return []
  return Array.from({ length: Math.min(14, days) }, (_, index) => {
    const date = new Date(); date.setDate(date.getDate() + index)
    const material = materials[index % materials.length]!
    return { title: `${index < materials.length ? '阅读与整理' : '回顾与自查'} · ${material.name}`, documentId: material.id, minutes, date: localDate(date) }
  })
}

export function validateDraft(tasks: Array<{ title: string; date: string; minutes: number; documentId?: string }>, materials: Material[], dailyBudget: number) {
  const totals: Record<string, number> = {}
  if (!tasks.length || tasks.length > 30) return false
  for (const task of tasks) {
    if (!task.title.trim() || task.title.length > 160 || !/^\d{4}-\d{2}-\d{2}$/.test(task.date) || task.date < today()) return false
    const parsed = new Date(`${task.date}T12:00:00`)
    if (Number.isNaN(parsed.getTime()) || localDate(parsed) !== task.date) return false
    if (!Number.isInteger(task.minutes) || task.minutes < 5 || task.minutes > dailyBudget) return false
    if (!task.documentId || !materials.some(m => m.id === task.documentId)) return false
    totals[task.date] = (totals[task.date] ?? 0) + task.minutes
    if (totals[task.date]! > dailyBudget) return false
  }
  return true
}
