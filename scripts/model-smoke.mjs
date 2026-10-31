import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

await mkdir('artifacts', { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))
let configured = false
let failed = false
let requests = 0
await page.route('**/api/ai/status', route => route.fulfill({ json: { configured, provider: '硅基流动', model: 'protocol-model', embeddingModel: 'BAAI/bge-m3' } }))
await page.route('**/api/ai/check', route => {
  requests++
  return route.fulfill({ json: { checkedAt: new Date().toISOString(), results: [
    { capability: 'tools', ok: !failed, message: failed ? '密钥验证失败，请检查本地配置。' : '已校验流式工具调用结果。' },
    { capability: 'embedding', ok: true, message: '已返回 1024 维有效向量。' }
  ] } })
})
try {
  await page.goto('http://127.0.0.1:3000/?view=settings', { waitUntil: 'networkidle' })
  await expect(page.getByText('尚未配置密钥', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '测试连接', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('填写 API Key')
  expect(requests).toBe(0)
  configured = true
  await page.getByRole('button', { name: '测试连接', exact: true }).click()
  await expect(page.getByText('连接测试通过', { exact: true })).toBeVisible()
  await expect(page.getByText('流式工具调用 · 通过', { exact: true })).toBeVisible()
  await expect(page.getByText('向量检索接口 · 通过', { exact: true })).toBeVisible()
  await page.screenshot({ path: 'artifacts/model-settings-desktop.png', fullPage: true })
  failed = true
  await page.getByRole('button', { name: '测试连接', exact: true }).click()
  await expect(page.getByText('流式工具调用 · 未通过', { exact: true })).toBeVisible()
  await expect(page.getByText('向量检索接口 · 通过', { exact: true })).toBeVisible()
  await expect(page.getByText('连接测试通过', { exact: true })).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.locator('.sidebar').evaluate(element => element.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy()
  await page.screenshot({ path: 'artifacts/model-settings-mobile.png', fullPage: true })
  expect(errors).toEqual([])
  console.log('PASS: 模型设置界面：无密钥拦截、配置刷新、独立检查结果、失败状态和手机布局。使用协议占位响应，未调用真实供应商。')
} finally { await context.close(); await browser.close() }
