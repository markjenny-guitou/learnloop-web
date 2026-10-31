import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { APICallError } from 'ai'

export function modelProvider() {
  const config = useRuntimeConfig()
  if (!config.aiApiKey.trim()) throw createError({ statusCode: 503, statusMessage: 'Model not configured', data: { message: '模型尚未配置，请在项目 .env 中设置密钥后重启。' } })
  return createOpenAICompatible({ name: 'learning-provider', apiKey: config.aiApiKey.trim(), baseURL: config.aiBaseUrl.trim().replace(/\/+$/, '') })
}

export function providerLabel(baseUrl: string) {
  try {
    const host = new URL(baseUrl).hostname
    if (host === 'api.siliconflow.cn') return '硅基流动'
    if (host === 'dashscope.aliyuncs.com') return '阿里云百炼'
  } catch { /* Invalid addresses are reported when a request is made. */ }
  return '兼容模型服务'
}

export function modelErrorMessage(error: unknown) {
  const code = APICallError.isInstance(error) ? error.statusCode : undefined
  if (code === 401) return '密钥验证失败，请检查本地 .env 中的 API Key。'
  if (code === 403) return '当前账户无访问权限，请检查实名认证和模型授权。'
  if (code === 404) return '接口或模型不存在，请核对 Base URL 和完整模型 ID。'
  if (code === 429 || code === 402) return '调用受限，请检查账户余额、配额，或稍后重试。'
  if (code === 400 || code === 422) return '模型拒绝了请求参数，请确认支持流式工具调用及指定工具。'
  return '模型请求失败，请检查服务地址、模型权限和网络后重试。'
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
