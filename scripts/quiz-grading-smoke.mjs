import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

await mkdir('artifacts', { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } })
await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.abort())
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))
const records = () => page.evaluate(async () => {
  const database = await new Promise((resolve, reject) => { const request = indexedDB.open('learnloop-v1'); request.onsuccess = () => resolve(request.result); request.onerror = reject })
  try { return await new Promise((resolve, reject) => { const request = database.transaction('quizzes').objectStore('quizzes').getAll(); request.onsuccess = () => resolve(request.result); request.onerror = reject }) }
  finally { database.close() }
})
let receivedReview
await context.route('**/api/ai/status', route => route.fulfill({ json: { configured: true, model: 'TEST_PROTOCOL_ONLY', embeddingModel: 'TEST_PROTOCOL_ONLY' } }))
await context.route('**/api/ai/embeddings', route => route.fulfill({ json: { embeddings: route.request().postDataJSON().texts.map(() => [1, 0, 0]) } }))
await context.route('**/api/ai/quiz', route => {
  const body = route.request().postDataJSON()
  const evidence = [{ chunkId: body.sources[0].id, quote: '流程记录的唯一状态是 LOCAL_READY' }]
  let output
  if (body.mode === 'generate') output = { status: 'ready', note: '协议测试', questions: [
    { kind: 'single', stem: '请选择记录中出现的唯一状态标记', options: ['LOCAL_WAIT', 'LOCAL_READY', 'LOCAL_STOP', 'LOCAL_SKIP'], answer: 'B', explanation: '原文的状态标记对应参考选项 B。', evidence },
    { kind: 'short', stem: '写出记录中出现的唯一状态标记', options: [], answer: 'LOCAL_READY', explanation: '根据记录核对完整状态标记。', evidence }
  ] }
  else {
    receivedReview = body.responses[0]
    output = { reviews: [{ questionId: receivedReview.question.id, verdict: 'incorrect', feedback: '你的作答 LOCAL_STOP 与原文及固定参考 LOCAL_READY 不同，应重新核对状态标记。', evidence, answer: 'LOCAL_STOP', question: { answer: 'LOCAL_STOP' } }] }
  }
  return route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify({ type: 'result', output })}\n\ndata: {"type":"done"}\n\n` })
})
try {
  await page.goto('http://127.0.0.1:3000/?view=materials', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '上传资料', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({ name: '核对协议.txt', mimeType: 'text/plain', buffer: Buffer.from('流程记录的唯一状态是 LOCAL_READY，此标记仅用于软件验证。') })
  await page.locator('.consent-checkbox input').check()
  await page.getByRole('button', { name: '添加到学习空间', exact: true }).click()
  await expect(page.locator('.file-table-row')).toHaveCount(1)
  await page.getByRole('button', { name: '智慧出题', exact: true }).click()
  await page.locator('.quiz-documents input').check()
  await page.locator('#quiz-count').selectOption('2')
  await page.getByRole('button', { name: '生成我的练习', exact: true }).click()
  await expect(page.locator('.quiz-question')).toBeVisible()
  const original = (await records())[0]
  await expect(page.locator('.quiz-fixed-reference')).toHaveCount(0)
  await page.locator('.quiz-options input').nth(1).check()
  await page.locator('.quiz-options input').nth(0).check()
  await page.getByRole('button', { name: '下一题', exact: true }).click()
  await page.getByRole('textbox', { name: '简答题作答' }).fill('LOCAL_STOP')
  await expect.poll(async () => (await records())[0].answers[original.questions[1].id]).toBe('LOCAL_STOP')
  expect((await records())[0].questions).toEqual(original.questions)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.quiz-history-open').first().click()
  await page.getByRole('button', { name: '下一题', exact: true }).click()
  await page.getByRole('button', { name: '交卷并查看反馈', exact: true }).click()
  await expect(page.locator('.quiz-assessment')).toContainText('需要再回顾')
  await expect(page.locator('.quiz-your-answer')).toContainText('LOCAL_STOP')
  await expect(page.locator('.quiz-fixed-reference')).toContainText('LOCAL_READY')
  await expect(page.locator('.quiz-fixed-reference')).not.toContainText('LOCAL_STOP')
  await expect(page.locator('.quiz-grading-record')).toContainText('与你的作答提交给模型')
  expect(receivedReview.answer).toBe('LOCAL_STOP')
  expect(receivedReview.question.answer).toBe('LOCAL_READY')
  expect((await records())[0].questions).toEqual(original.questions)
  await page.getByRole('button', { name: '第 1 题', exact: true }).click()
  await expect(page.locator('.quiz-options>label.incorrect')).toContainText('LOCAL_WAIT')
  await expect(page.locator('.quiz-options>label.correct')).toContainText('LOCAL_READY')
  await expect(page.locator('.quiz-choice-comparison')).toContainText('编号不同')
  await expect(page.locator('.quiz-result-stats')).toContainText('2需要回顾')
  await page.screenshot({ path: 'artifacts/quiz-grading-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.locator('.sidebar').evaluate(element => element.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: 'artifacts/quiz-grading-mobile.png', fullPage: true })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.quiz-history-open').first().click()
  await expect(page.locator('.quiz-fixed-reference')).toContainText('B · LOCAL_READY')
  expect((await records())[0].questions).toEqual(original.questions)
  expect(errors).toEqual([])
  console.log('PASS: 单选和简答错答判定、固定参考不受作答及点评附加字段影响、提交请求分离、刷新持久化、答案对照和手机布局。使用协议测试响应。')
} finally { await context.close(); await browser.close() }
