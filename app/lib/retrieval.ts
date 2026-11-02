import type { AIConfig, Chunk } from '../../shared/types'
import { rankChunks, type SearchMode, type SearchReport, type RankedChunk } from '../../shared/retrieval'

async function inWorker(chunks: Chunk[], query: string, mode: SearchMode, vector: number[] | undefined, model: string, limit: number, signal?: AbortSignal): Promise<RankedChunk[]> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (typeof Worker === 'undefined') return rankChunks(chunks, query, mode, vector, model, limit)
  const worker = new Worker(new URL('../workers/retrieval.worker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise((resolve, reject) => {
      const stop = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')) }
      const timer = setTimeout(() => { cleanup(); reject(new Error('检索计算超时，请缩小资料范围')) }, 20000)
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop) }
      signal?.addEventListener('abort', stop, { once: true })
      worker.onmessage = event => { cleanup(); event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.results) }
      worker.onerror = () => { cleanup(); reject(new Error('无法启动检索线程，请刷新后重试')) }
      try { worker.postMessage({ chunks: chunks.map(c=>({...c,vector:c.vector?Array.from(c.vector):undefined})), query, mode, vector: vector ? Array.from(vector) : undefined, model, limit }) }
      catch(err) { cleanup(); reject(err) }
    })
  } finally { worker.terminate() }
}
export async function searchMaterials(chunks: Chunk[], query: string, config: AIConfig, options: { mode?: SearchMode; rerank?: boolean; limit?: number; signal?: AbortSignal } = {}): Promise<SearchReport> {
  const start = performance.now(), notes: string[] = [], mode = options.mode ?? 'hybrid', limit = options.limit ?? 6
  const indexed = chunks.filter(c => c.vector && c.embeddingModel === config.embeddingModel).length
  let vector: number[] | undefined
  if (mode !== 'lexical' && config.configured && indexed) {
    try { const response = await $fetch<{ embeddings: number[][] }>('/api/ai/embeddings', { method: 'POST', body: { texts: [query] }, signal: options.signal }); vector = response.embeddings[0] }
    catch { if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError'); notes.push('查询向量请求失败，已回退关键词检索') }
  } else if (mode !== 'lexical') notes.push('当前没有可用的同模型向量，使用关键词检索')
  if (mode === 'semantic' && !vector) throw new Error('没有可用查询向量，不能将关键词结果作为纯向量评估')
  let results = await inWorker(chunks, query, mode, vector, config.embeddingModel, options.rerank ? 20 : limit, options.signal)
  let reranked = false
  if (options.rerank && config.rerankModel && results.length) {
    try {
      const response = await $fetch<{ results: Array<{ index: number; relevance_score: number }> }>('/api/ai/rerank', { method: 'POST', body: { query, documents: results.map(r => r.chunk.text), topN: limit }, signal: options.signal })
      const original = results
      if (!response.results.length || response.results.some(r => !original[r.index] || !Number.isFinite(r.relevance_score)) || new Set(response.results.map(r => r.index)).size !== response.results.length) throw new Error('Invalid rerank response')
      results = response.results.map(r => ({ ...original[r.index]!, rerankScore: r.relevance_score })); reranked = true
    } catch { if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError'); notes.push('重排序失败，保留融合排序；本次不计为重排序成功') }
  } else if (options.rerank && !config.rerankModel) notes.push('未配置重排序模型，保留融合排序')
  return { results: results.slice(0, limit), mode, elapsedMs: Math.round(performance.now() - start), indexed, total: chunks.length, reranked, notes }
}
