import { chromium, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'

await mkdir('artifacts/visual-refresh', { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } })
const page = await context.newPage()
const errors = [], externalFonts = [], checks = [], contrast = []
let releaseStatus
const statusGate = new Promise(resolve => { releaseStatus = resolve })
page.on('pageerror', error => errors.push(error.message))
page.on('request', request => { if (/fonts\.(googleapis|gstatic)\.com/.test(request.url())) externalFonts.push(request.url()) })
await context.route('**/api/ai/status', async route => { await statusGate; await route.fulfill({ json: { configured: false, provider: '硅基流动', model: 'protocol-model', embeddingModel: 'BAAI/bge-m3' } }) })
const views = [['overview', '学习总览'], ['materials', '我的资料'], ['workspace', 'AI 学习助手'], ['plan', '学习计划'], ['quiz', '智慧出题'], ['review', '学习回顾'], ['notes', '我的笔记'], ['settings', '设置与数据']]
async function settled(view) {
  await expect(page.locator(`.view-scene[data-view="${view}"]`)).toBeVisible()
  await expect.poll(() => page.locator('.view-scene').evaluate(element => getComputedStyle(element).opacity)).toBe('1')
  await expect(page.locator('.page-enter-active,.page-leave-active')).toHaveCount(0)
}
async function revealBelowFold() {
  for (let count = 0; count < 10; count++) {
    if (!await page.locator('.reveal-pending').count()) break
    const target = await page.locator('.reveal-pending').first().elementHandle()
    if (!target) break
    await target.scrollIntoViewIfNeeded()
    await expect.poll(() => target.evaluate(element => element.classList.contains('reveal-pending'))).toBe(false)
  }
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
}
const inspectContrast = () => {
  const rgb = color => color.match(/[\d.]+/g)?.map(Number) ?? [255, 255, 255]
  const luminance = values => values.slice(0, 3).map(value => { const n = value / 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4 }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
  return [...document.querySelectorAll('main *, .sidebar *')].filter(element => element.getClientRects().length && !element.closest('[inert],[aria-hidden="true"]') && [...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim()) && !['STYLE', 'SCRIPT', 'OPTION'].includes(element.tagName)).flatMap(element => {
    const style = getComputedStyle(element)
    if (Number(style.opacity) < .99 || element.closest('button:disabled')) return []
    let parent = element, background = [255, 255, 255]
    const layers = []
    while (parent) { layers.push(rgb(getComputedStyle(parent).backgroundColor)); parent = parent.parentElement }
    for (const color of layers.reverse()) { const alpha = color[3] ?? 1; background = background.map((value, index) => color[index] * alpha + value * (1 - alpha)) }
    const a = luminance(rgb(style.color)), b = luminance(background)
    const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    const large = parseFloat(style.fontSize) >= 24 || parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700
    return ratio + .02 < (large ? 3 : 4.5) ? [{ selector: element.className, text: element.textContent.trim().slice(0, 48), color: style.color, ratio: Number(ratio.toFixed(2)) }] : []
  })
}
try {
  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText('正在打开你的学习空间', { exact: true })).toBeVisible()
  releaseStatus()
  await settled('overview')
  checks.push('真实初始化阶段显示骨架，完成后展示数据')
  for (const [view, label] of views) {
    if (view !== 'overview') await page.getByRole('button', { name: label, exact: true }).click()
    await settled(view)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    contrast.push({ view, issues: await page.evaluate(inspectContrast) })
    await revealBelowFold()
    await page.screenshot({ path: `artifacts/visual-refresh/${view}-desktop.png`, fullPage: true, animations: 'disabled' })
  }
  checks.push('八个视图的桌面布局、滚动呈现与横向溢出检查')
  await page.getByRole('button', { name: '收起侧栏', exact: true }).click()
  await expect.poll(() => page.locator('.main-shell').evaluate(element => element.getBoundingClientRect().x)).toBe(0)
  await expect(page.locator('.sidebar')).toHaveAttribute('inert', '')
  await page.getByRole('button', { name: '展开侧栏', exact: true }).click()
  await expect.poll(() => page.locator('.main-shell').evaluate(element => element.getBoundingClientRect().x)).toBe(248)
  checks.push('桌面侧栏收起、展开与隐藏焦点隔离')
  await page.getByRole('button', { name: '我的资料', exact: true }).click()
  await settled('materials')
  const trigger = page.getByRole('button', { name: '上传资料', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '添加学习资料', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused()
  await dialog.evaluate(element => { const nodes = [...element.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)')].filter(node => node.getClientRects().length); nodes.at(-1).focus() })
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused()
  expect(await dialog.getByRole('button', { name: '关闭弹窗', exact: true }).evaluate(element => getComputedStyle(element).outlineColor)).toBe('rgb(41, 41, 41)')
  await page.screenshot({ path: 'artifacts/visual-refresh/upload-dialog.png', animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  checks.push('弹窗初始焦点、Tab循环、Escape与焦点恢复')
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog', { name: '搜索你的资料', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  checks.push('键盘搜索快捷键')
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 900 })
    if (width === 390) { await page.getByRole('button', { name: '打开导航', exact: true }).click(); await page.getByRole('button', { name: '学习总览', exact: true }).click() }
    else await page.getByRole('button', { name: '学习总览', exact: true }).click()
    await settled('overview'); await revealBelowFold()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `artifacts/visual-refresh/overview-${width}.png`, fullPage: true, animations: 'disabled' })
  }
  const menu = page.getByRole('button', { name: '打开导航', exact: true })
  await menu.click()
  await expect(page.getByRole('dialog', { name: '工作台导航', exact: true })).toBeVisible()
  await expect(page.locator('.main-shell')).toHaveAttribute('inert', '')
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await expect(page.locator('.sidebar')).toHaveAttribute('inert', '')
  await menu.click()
  await page.getByRole('button', { name: '智慧出题', exact: true }).click()
  await settled('quiz'); await revealBelowFold()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: 'artifacts/visual-refresh/quiz-mobile.png', fullPage: true, animations: 'disabled' })
  checks.push('平板、手机布局以及移动导航遮罩、Escape和焦点恢复')
  const reduced = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  await reduced.route('**/api/ai/status', route => route.fulfill({ json: { configured: false, model: '', embeddingModel: '' } }))
  const rp = await reduced.newPage()
  await rp.goto('http://127.0.0.1:3000/', { waitUntil: 'domcontentloaded' })
  await rp.locator('.hero-card').waitFor()
  expect(await rp.locator('.reveal-pending').count()).toBe(0)
  expect(await rp.locator('.view-scene').evaluate(element => parseFloat(getComputedStyle(element).transitionDuration))).toBeLessThan(.001)
  await rp.keyboard.press('Tab')
  await expect(rp.getByRole('link', { name: '跳到主要内容', exact: true })).toBeFocused()
  await rp.keyboard.press('Enter')
  await expect(rp.locator('#main-content')).toBeFocused()
  await reduced.close()
  checks.push('减少动态效果、键盘跳过导航与主要内容焦点')
  expect(externalFonts).toEqual([])
  expect(errors).toEqual([])
  checks.push('不请求外部字体，无浏览器运行错误；未调用真实模型')
  await writeFile('artifacts/visual-refresh/report.json', JSON.stringify({ checks, contrast, errors, externalFonts }, null, 2))
  expect(contrast.flatMap(item => item.issues)).toEqual([])
  console.log(JSON.stringify({ checks, contrastIssues: contrast.filter(item => item.issues.length), errors, externalFonts }, null, 2))
} finally { releaseStatus(); await context.close(); await browser.close() }
