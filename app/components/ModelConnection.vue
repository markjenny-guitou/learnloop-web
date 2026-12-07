<script setup lang="ts">
import type { AIConfig, AIConnectionCheck } from '../../shared/types'

const props = defineProps<{ config: AIConfig; pending?: boolean }>()
const emit = defineEmits<{ refresh: [config: AIConfig] }>()
const checking = ref(false)
const result = ref<AIConnectionCheck | null>(null)
const error = ref('')
const verified = computed(() => result.value?.results.length === 2 && result.value.results.every(item => item.ok))
let abort: AbortController | undefined
watch(() => [props.config.model, props.config.embeddingModel, props.config.provider, props.config.configured], () => { result.value = null })
async function check() {
  if (checking.value) return
  checking.value = true; error.value = ''; result.value = null
  abort = new AbortController()
  try {
    const config = await $fetch<AIConfig>('/api/ai/status', { signal: abort.signal, timeout: 5000, retry: 0 })
    emit('refresh', config)
    if (!config.configured) { error.value = '请先在本地 .env 中填写 API Key，并重启服务。'; return }
    result.value = await $fetch<AIConnectionCheck>('/api/ai/check', { method: 'POST', signal: abort.signal, timeout: 40000, retry: 0 })
  } catch (err) {
    if (!abort.signal.aborted) {
      const code = (err as { statusCode?: number }).statusCode
      error.value = code === 429 ? '测试过于频繁，请稍后重试。' : '连接测试未完成，请检查配置并重试。'
    }
  } finally { checking.value = false }
}
onBeforeUnmount(() => abort?.abort())
</script>

<template>
  <section class="panel settings-panel model-connection">
    <div class="section-title"><h2><Icon name="Sparkles" :size="19" />AI 模型连接</h2><span class="status-badge" :class="{ semantic: verified }"><i />{{ pending ? '正在检查配置' : verified ? '连接测试通过' : config.configured ? '已配置 · 待验证' : '尚未配置密钥' }}</span></div>
    <p>统一连接模型服务，开启资料答疑、智慧出题和语义检索。密钥由服务端管理。</p>
    <div class="setting-row"><span>服务商</span><strong>{{ config.provider || '兼容模型服务' }}</strong></div>
    <div class="setting-row"><span>答疑与出题</span><strong class="model-id">{{ config.model || '未设置' }}</strong></div>
    <div class="setting-row"><span>资料向量化</span><strong class="model-id">{{ config.embeddingModel || '未设置' }}</strong></div>
    <div class="setting-row"><span>候选片段重排序</span><strong class="model-id">{{ config.rerankModel || '未启用 · 使用融合排序' }}</strong></div>
    <div class="setting-row"><span>图片研学</span><strong class="model-id">{{ config.visionModel || '未启用 · 需配置视觉模型' }}</strong></div>
    <div class="connection-actions"><button class="button secondary" :disabled="checking" @click="check"><Icon name="RefreshCw" :size="15" />{{ checking ? '正在测试…' : '测试连接' }}</button><p>会使用少量模型额度，仅发送测试标记，不发送学习资料。</p></div>
    <div v-if="checking" class="connection-pending" role="status">正在分别检查流式工具调用与向量化，请稍候…</div>
    <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
    <div v-if="result" class="connection-results" aria-live="polite">
      <div v-for="item in result.results" :key="item.capability" class="connection-result" :class="{ failed: !item.ok }"><Icon :name="item.ok ? 'CheckCircle2' : 'AlertCircle'" :size="17" /><div><strong>{{ item.capability === 'tools' ? '流式工具调用' : '向量检索接口' }} · {{ item.ok ? '通过' : '未通过' }}</strong><p>{{ item.message }}</p></div></div>
      <small>这是本次接口测试结果，不代表题目准确性或学习效果已验证。更换模型后需重新测试、重建语义索引。</small>
    </div>
    <div class="config-guide"><h3>硅基流动接入</h3><ol><li>打开项目根目录的 <code>.env</code>（不存在时复制 <code>.env.example</code>）。</li><li>填写 <code>NUXT_AI_API_KEY</code>，模型 ID 从硅基流动控制台完整复制。</li><li>服务地址使用 <code>https://api.siliconflow.cn/v1</code>，重启服务后点击「测试连接」。</li></ol><p>对话模型需要支持流式输出与指定工具调用；向量模型用于资料检索。模型可用性以账户权限和服务商目录为准。</p></div>
  </section>
</template>

<style scoped>

.model-id{overflow-wrap:anywhere;text-align:right;max-width:75%}
.connection-actions{display:flex;align-items:center;gap:16px;margin:20px 0 8px}
.connection-actions>p,.connection-result p{font-size:14px;line-height:1.8;color:var(--muted)}
.connection-pending,.connection-error{margin-top:16px;padding:12px 14px;border-radius:8px;font-size:14px;line-height:1.8}
.connection-pending{background:#f7f7f7}
.connection-error{background:#fff2ec;color:#9b4f35}
.connection-results{margin-top:18px;padding:16px;background:#f7f7f7;border-radius:10px}
.connection-result{display:flex;gap:10px;color:#262626;padding:8px 0;align-items:flex-start}
.connection-result>svg{margin-top:3px}
.connection-result strong{font-size:14px}
.connection-result.failed{color:#9b4f35}
.connection-results>small{display:block;font-size:14px;line-height:1.8;color:var(--muted);margin-top:10px}
@media(max-width:600px){.connection-actions{align-items:flex-start;flex-direction:column;gap:10px}
.model-id{max-width:100%;text-align:left}
.connection-results{padding:12px}
.connection-actions>p{font-size:14px}}

</style>
