import { rankChunks } from '../../shared/retrieval'
self.onmessage = event => {
  try { const { chunks, query, mode, vector, model, limit } = event.data; self.postMessage({ results: rankChunks(chunks, query, mode, vector, model, limit) }) }
  catch { self.postMessage({ error: '检索计算失败' }) }
}
