import { embedMany } from 'ai'
import { z } from 'zod'
import { modelProvider, limitRequest } from '../../utils/provider'

export default defineEventHandler(async event => {
  if (Number(getHeader(event, 'content-length')) > 100000) throw createError({ statusCode: 413 })
  limitRequest(`emb:${getRequestIP(event)}`, 60)
  const parsed = z.object({ texts: z.array(z.string().min(1).max(3000)).min(1).max(8) }).safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid embedding input' })
  const provider = modelProvider()
  try {
    const result = await embedMany({ model: provider.embeddingModel(useRuntimeConfig().aiEmbeddingModel), values: parsed.data.texts, maxRetries: 1, abortSignal: AbortSignal.timeout(45000) })
    return { embeddings: result.embeddings }
  } catch { throw createError({ statusCode: 502, statusMessage: 'Embedding failed', data: { message: '向量化失败，请检查模型配置与网络。资料仍可通过关键词检索。' } }) }
})
