export default defineEventHandler(() => {
  const config = useRuntimeConfig()
  return { configured: Boolean(config.aiApiKey), model: config.aiModel, embeddingModel: config.aiEmbeddingModel }
})
