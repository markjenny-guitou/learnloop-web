import { z } from 'zod'
import { limitRequest } from '../../utils/provider'
const input = z.object({ query: z.string().trim().min(1).max(1000), documents: z.array(z.string().min(1).max(3000)).min(1).max(20), topN: z.number().int().min(1).max(10) })
export default defineEventHandler(async event => {
  limitRequest(`rerank:${getRequestIP(event)}`, 20)
  const raw = await readRawBody(event)
  if (!raw || raw.length > 100000) throw createError({ statusCode: 413 })
  let body: z.infer<typeof input>
  try { body = input.parse(JSON.parse(raw)) } catch { throw createError({ statusCode: 400 }) }
  const config = useRuntimeConfig()
  if (!config.aiApiKey || !config.aiRerankModel) throw createError({ statusCode: 503, statusMessage: 'Rerank model not configured' })
  try {
    const result = await $fetch<{ results: Array<{ index: number; relevance_score: number }> }>(`${config.aiBaseUrl.replace(/\/+$/, '')}/rerank`, {
      method: 'POST', headers: { Authorization: `Bearer ${config.aiApiKey}` },
      body: { model: config.aiRerankModel, query: body.query, documents: body.documents, top_n: Math.min(body.topN, body.documents.length), return_documents: false }, timeout: 25000, retry: 0
    })
    const parsed=z.object({ results: z.array(z.object({ index: z.number().int().min(0).max(body.documents.length - 1), relevance_score: z.number().finite() })).min(1).max(body.topN) }).parse(result)
    if(new Set(parsed.results.map(r=>r.index)).size!==parsed.results.length)throw new Error('Duplicate rerank indices')
    return parsed
  } catch { throw createError({ statusCode: 502, statusMessage: 'Rerank failed' }) }
})
