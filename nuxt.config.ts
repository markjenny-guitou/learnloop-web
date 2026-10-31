export default defineNuxtConfig({
  compatibilityDate: '2026-10-30',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css', '~/assets/adaptive.css', '~/assets/quiz.css'],
  app: {
    head: {
      title: '知循 LearnLoop · 让学习有迹可循',
      meta: [{ name: 'description', content: '由你的资料驱动的 AI 学习工作台。整理资料、查证来源、规划学习与持续回顾。' }],
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
      htmlAttrs: { lang: 'zh-CN' }
    }
  },
  runtimeConfig: {
    aiApiKey: '',
    aiBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    aiModel: 'qwen-plus',
    aiEmbeddingModel: 'text-embedding-v4'
  },
  typescript: { strict: true }
})
