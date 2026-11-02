import { providerLabel } from '../../utils/provider'

export default defineEventHandler(() => {
  const config = useRuntimeConfig()
  return { configured: Boolean(config.aiApiKey.trim()), model: config.aiModel, embeddingModel: config.aiEmbeddingModel, rerankModel: config.aiRerankModel, visionModel: config.aiVisionModel, provider: providerLabel(config.aiBaseUrl) }
})
