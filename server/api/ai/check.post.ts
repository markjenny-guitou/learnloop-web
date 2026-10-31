import { embedMany, streamText, tool } from 'ai'
import { z } from 'zod'
import type { AIConnectionCheck } from '../../../shared/types'
import { limitRequest, modelErrorMessage, modelProvider } from '../../utils/provider'

export default defineEventHandler(async event => {
  limitRequest(`connection-check:${getRequestIP(event)}`, 3)
  const provider = modelProvider()
  const config = useRuntimeConfig()
  const abort = new AbortController()
  const timeout = setTimeout(() => abort.abort(), 35000)
  const close = () => abort.abort()
  event.node.res.on('close', close)
  const schema = z.object({ ready: z.literal(true) })
  type Result = AIConnectionCheck['results'][number]
  const failure = (capability: Result['capability'], error: unknown): Result => ({
    capability, ok: false,
    message: abort.signal.aborted ? '连接测试超时或已取消，请稍后重试。' : modelErrorMessage(error)
  })
  try {
    const results = await Promise.all([
      (async (): Promise<Result> => {
        try {
          const result = streamText({
            model: provider.chatModel(config.aiModel),
            system: '这是接口连通性测试。请调用 checkConnection 工具，参数 ready 为 true，不输出其他内容。',
            prompt: '提交连接测试结果。',
            tools: { checkConnection: tool({ description: '提交接口连接测试结果', inputSchema: schema }) },
            toolChoice: { type: 'tool', toolName: 'checkConnection' },
            providerOptions: { learningProvider: { enable_thinking: false } },
            maxOutputTokens: 128, maxRetries: 0, abortSignal: abort.signal
          })
          let valid = false
          let received = 0
          for await (const part of result.fullStream) {
            if (part.type === 'error') throw part.error
            if (part.type === 'tool-input-delta') received += part.delta.length
            if (part.type === 'tool-call' && part.toolName === 'checkConnection') valid = schema.safeParse(part.input).success
          }
          if (!valid || !received) return { capability: 'tools', ok: false, message: '请求已返回，但未收到有效的流式工具结果；当前模型尚不能通过出题接口兼容性检查。' }
          return { capability: 'tools', ok: true, message: '已收到并校验流式工具调用结果，可继续测试答疑与出题。' }
        } catch (error) { return failure('tools', error) }
      })(),
      (async (): Promise<Result> => {
        try {
          const result = await embedMany({ model: provider.embeddingModel(config.aiEmbeddingModel), values: ['LEARNLOOP_CONNECTION_CHECK'], maxRetries: 0, abortSignal: abort.signal })
          const vector = result.embeddings[0]
          if (result.embeddings.length !== 1 || !vector?.length || !vector.every(Number.isFinite)) return { capability: 'embedding', ok: false, message: '向量接口返回格式异常，请核对向量模型。' }
          return { capability: 'embedding', ok: true, message: `已返回 ${vector.length} 维有效向量，可建立资料语义索引。` }
        } catch (error) { return failure('embedding', error) }
      })()
    ])
    setHeader(event, 'Cache-Control', 'no-store')
    return { checkedAt: new Date().toISOString(), results } satisfies AIConnectionCheck
  } finally {
    clearTimeout(timeout)
    event.node.res.off('close', close)
  }
})
