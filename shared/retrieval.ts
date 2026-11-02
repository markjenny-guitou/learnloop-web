import type { Chunk } from './types'

export type SearchMode = 'lexical' | 'semantic' | 'hybrid'
export interface RankedChunk { chunk: Chunk; score: number; lexicalRank?: number; semanticRank?: number; rerankScore?: number }
export interface SearchReport { results: RankedChunk[]; mode: SearchMode; elapsedMs: number; indexed: number; total: number; reranked: boolean; notes: string[] }
function tokens(text: string) {
  const words: string[] = text.toLowerCase().match(/[a-z0-9_]+/g) ?? []
  for (const sequence of text.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (sequence.length === 1) words.push(sequence)
    else for (let i = 0; i < sequence.length - 1; i++) words.push(sequence.slice(i, i + 2))
  }
  return words
}
function similarity(a: number[], b: number[]) {
  if (!a.length || a.length !== b.length) return 0
  let dot = 0, aa = 0, bb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; aa += a[i]! ** 2; bb += b[i]! ** 2 }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0
}
/** BM25 lexical ranking and reciprocal rank fusion; scores are not confidence. */
export function rankChunks(chunks: Chunk[], query: string, mode: SearchMode = 'hybrid', vector?: number[], model?: string, limit = 6): RankedChunk[] {
  if (!query.trim() || !chunks.length) return []
  const documents = chunks.map(c => tokens(c.text))
  const counts = documents.map(document=>{const result=new Map<string,number>();for(const term of document)result.set(term,(result.get(term)??0)+1);return result})
  const average = documents.reduce((sum, d) => sum + d.length, 0) / chunks.length || 1
  const queryTokens = [...new Set(tokens(query))]
  const frequencies = new Map(queryTokens.map(token => [token, counts.filter(d => d.has(token)).length]))
  const lexical = chunks.map((chunk, index) => {
    const document = documents[index]!
    const score = queryTokens.reduce((sum, token) => {
      const count = counts[index]!.get(token) ?? 0
      const df = frequencies.get(token) ?? 0
      const idf = Math.log(1 + (chunks.length - df + .5) / (df + .5))
      return sum + idf * count * 2.2 / (count + 1.2 * (.25 + .75 * document.length / average))
    }, 0)
    return { chunk, score }
  }).filter(r => r.score > 0).sort((a, b) => b.score - a.score)
  const semantic = vector ? chunks.filter(c => c.vector && c.embeddingModel === model)
    .map(chunk => ({ chunk, score: similarity(chunk.vector!, vector) })).filter(r => r.score > .3).sort((a, b) => b.score - a.score) : []
  if (mode === 'lexical') return lexical.slice(0, limit).map((r, i) => ({ ...r, lexicalRank: i + 1 }))
  if (mode === 'semantic') return semantic.slice(0, limit).map((r, i) => ({ ...r, semanticRank: i + 1 }))
  const fused = new Map<string, RankedChunk>()
  for (const [list, key] of [[lexical.slice(0, 30), 'lexicalRank'], [semantic.slice(0, 30), 'semanticRank']] as const) {
    list.forEach(({ chunk }, i) => { const row = fused.get(chunk.id) ?? { chunk, score: 0 }; row.score += 1 / (61 + i); row[key] = i + 1; fused.set(chunk.id, row) })
  }
  return [...fused.values()].sort((a, b) => b.score - a.score).slice(0, limit)
}

export function retrievalMetrics(actual: string[], expected: string[], k = 5) {
  const relevant = new Set(expected), top = [...new Set(actual)].slice(0, k)
  if (!relevant.size) throw new Error('请先人工标注相关片段，再计算指标')
  const hits = top.filter(id => relevant.has(id)).length
  const rank = top.findIndex(id => relevant.has(id))
  return { hit: Number(hits > 0), recall: hits / relevant.size, reciprocalRank: rank < 0 ? 0 : 1 / (rank + 1) }
}
