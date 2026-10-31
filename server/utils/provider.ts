import { createOpenAICompatible } from '@ai-sdk/openai-compatible'

export function modelProvider() {
  const config = useRuntimeConfig()
  if (!config.aiApiKey) throw createError({ statusCode: 503, statusMessage: 'Model not configured', data: { message: '模型尚未配置，请在项目 .env 中设置密钥后重启。' } })
  return createOpenAICompatible({ name: 'learning-provider', apiKey: config.aiApiKey, baseURL: config.aiBaseUrl })
}

const windows = new Map<string, { count: number; until: number }>()
export function limitRequest(key: string, max = 30) {
  const now = Date.now()
  if (windows.size > 1000) for (const [id, item] of windows) if (item.until < now) windows.delete(id)
  const entry = windows.get(key)
  if (entry && entry.until > now) {
    if (++entry.count > max) throw createError({ statusCode: 429, statusMessage: 'Too many requests' })
  } else windows.set(key, { count: 1, until: now + 60000 })
}
