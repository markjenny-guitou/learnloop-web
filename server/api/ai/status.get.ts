import { providerLabel } from '../../utils/provider'

export default defineEventHandler(() => {
  const config = useRuntimeConfig()
  return { configured: Boolean(config.aiApiKey.trim()), model: config.aiModel, embeddingModel: config.aiEmbeddingModel, provider: providerLabel(config.aiBaseUrl) }
})
