import { chromium, expect } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
await mkdir('artifacts/research-agent', { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } }), page = await context.newPage(), errors = [], calls = [], checks = []
page.on('pageerror', e => errors.push(e.message))
let scenario = 'normal', sequence = 0
const plan = { title: '软件状态记录研读', questions: [{ id: 'Q1', question: '记录中的初始状态是什么？', purpose: '找到起点原文' }, { id: 'Q2', question: '终止条件是否完整？', purpose: '确认缺失的终止依据' }] }
await context.route('**/api/ai/status', r => r.fulfill({ json: { configured: true, model: 'TEST_RESEARCH', embeddingModel: 'TEST_EMBED' } }))
await context.route('**/api/ai/embeddings', r => r.fulfill({ status: 503, json: { message: 'Protocol intentionally uses lexical fallback' } }))
await context.route('**/api/ai/research', async r => {
  const body = r.request().postDataJSON(); calls.push(body)
  if (scenario === 'slow') { await new Promise(resolve => setTimeout(resolve, 900)); return r.fulfill({ contentType: 'text/event-stream', body: 'data: {"type":"error","message":"模拟延时"}\n\n' }).catch(() => {}) }
  let name, input
  if (body.mode === 'plan') { name = 'planResearch'; input = plan }
  else if (!body.steps.length) { name = 'searchResearchMaterials'; input = { questionId: 'Q1', query: 'LOCAL_WAIT', reason: '定位初始状态' } }
  else if (body.steps.length === 1) { name = 'searchResearchMaterials'; input = { questionId: 'Q2', query: 'zznonexistentqq', reason: '先检查终止记录是否存在' } }
  else if (body.steps.length === 2) { name = 'searchResearchMaterials'; input = { questionId: 'Q2', query: 'LOCAL_READY', reason: '未找到终止记录，改查已知状态边界' } }
  else {
    name = 'finishResearch'
    const e1 = body.steps[0].output.evidence[0]?.id, e2 = body.steps[2].output.evidence[0]?.id
    input = { findings: [{ questionId: 'Q1', status: 'supported', conclusion: '记录起点为 LOCAL_WAIT。', evidenceIds: [scenario === 'bad-evidence' ? 'E99' : e1], gap: '' }, { questionId: 'Q2', status: 'partial', conclusion: '目前只有 LOCAL_READY 记录。', evidenceIds: [e2], gap: '需要补充终止状态与转换条件原文。' }] }
  }
  const output = { id: `call-${++sequence}`, name, input, model: 'TEST_RESEARCH' }
  return r.fulfill({ contentType: 'text/event-stream', body: `data: {"type":"progress","received":64}\n\ndata: ${JSON.stringify({ type: 'result', output })}\n\ndata: {"type":"done"}\n\n` })
})
const prepare = async () => { await page.getByLabel(/同意将问题/).check(); await page.getByRole('button', { name: /^(生成研读计划|重新规划研读)$/ }).click(); await expect(page.getByRole('button', { name: '确认计划，开始研读', exact: true })).toBeVisible() }
try {
  await page.goto('http://127.0.0.1:3000/?view=materials', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '上传资料', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles([{ name: '流程协议.md', mimeType: 'text/markdown', buffer: Buffer.from('软件测试协议：LOCAL_WAIT 是初始状态，随后进入 LOCAL_READY。此记录未提供终止条件。') }, { name: '私人备注.md', mimeType: 'text/markdown', buffer: Buffer.from('PRIVATE_SCOPE_MARKER，不允许在本次研读中读取。') }])
  await page.locator('.consent-checkbox input').check(); await page.getByRole('button', { name: '添加到学习空间', exact: true }).click(); await expect(page.locator('.file-table-row')).toHaveCount(2)
  await page.getByRole('button', { name: '证据实验室', exact: true }).click(); await page.getByRole('tab', { name: '专题研读', exact: true }).click()
  await page.locator('#research-goal').fill('对照软件状态记录，查证初始状态和终止条件。'); await page.getByLabel('流程协议.md', { exact: false }).check(); await prepare()
  expect(calls).toHaveLength(1); expect(calls[0].documents).toHaveLength(1); expect(JSON.stringify(calls[0])).not.toContain('PRIVATE_SCOPE_MARKER')
  await page.locator('#research-question-0').fill('记录中明确标记的初始状态是什么？')
  await page.getByRole('button', { name: '确认计划，开始研读', exact: true }).click(); await expect(page.locator('.agent-report')).toContainText('依据不完整', { timeout: 20000 })
  expect(calls).toHaveLength(5); expect(calls[1].plan.questions[0].question).toContain('明确标记'); expect(calls.at(-1).steps[1].output.evidence).toHaveLength(0); expect(calls.at(-1).steps[2].input.query).toBe('LOCAL_READY')
  expect(calls.at(-1).steps[0].output.strategy).toBe('lexical'); expect(JSON.stringify(calls)).not.toContain('PRIVATE_SCOPE_MARKER'); await expect(page.locator('.agent-timeline')).toContainText('关键词检索')
  checks.push('真实前端检索、规划后确认、可编辑子问题、范围隔离、空结果后改词补查及如实回退记录；工具决策为协议模拟')
  await page.locator('.agent-citation').first().click(); await expect(page.getByRole('dialog')).toContainText('LOCAL_WAIT'); await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0)
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: '导出 Markdown', exact: true }).click(); const downloaded = await download; await downloaded.saveAs('artifacts/research-agent/report.md'); const markdown = await readFile('artifacts/research-agent/report.md', 'utf8'); expect(markdown).toContain('实际检索记录'); expect(markdown).not.toContain('PRIVATE_SCOPE_MARKER')
  await page.getByRole('button', { name: '保存到我的笔记', exact: true }).click(); await expect(page.getByRole('button', { name: '研读报告已保存', exact: true })).toBeDisabled()
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await page.screenshot({ path: 'artifacts/research-agent/desktop.png', fullPage: true, animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 }); await expect.poll(() => page.locator('.sidebar').evaluate(e => e.getBoundingClientRect().right)).toBeLessThanOrEqual(1); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await page.screenshot({ path: 'artifacts/research-agent/mobile.png', fullPage: true, animations: 'disabled' }); await page.setViewportSize({ width: 1440, height: 1080 })
  await page.getByRole('button', { name: '我的笔记', exact: true }).click(); await expect(page.locator('.notes-grid')).toContainText('软件状态记录研读'); await expect(page.locator('.notes-grid')).toContainText('实际检索记录')
  checks.push('引用弹窗与Escape、实际记录导出、显式保存且不重复、390px无横向溢出')
  await page.getByRole('button', { name: '证据实验室', exact: true }).click(); await page.getByRole('tab', { name: '专题研读', exact: true }).click(); await expect(page.locator('#research-goal')).toHaveValue('')
  await page.locator('#research-goal').fill('测试证据校验边界'); await page.getByLabel('流程协议.md', { exact: false }).check(); scenario = 'bad-evidence'; await prepare(); await page.getByRole('button', { name: '确认计划，开始研读', exact: true }).click(); await expect(page.locator('.agent-error')).toContainText('证据'); await expect(page.locator('.agent-report')).toHaveCount(0)
  await page.locator('#research-goal').fill('测试取消正在进行的研读'); await expect(page.getByLabel(/同意将问题/)).not.toBeChecked(); scenario = 'slow'; await page.getByLabel(/同意将问题/).check(); await page.getByRole('button', { name: '生成研读计划', exact: true }).click(); await page.getByRole('button', { name: '停止执行', exact: true }).click(); await expect(page.locator('.agent-error')).toContainText('已停止'); await expect(page.locator('.agent-report')).toHaveCount(0)
  await page.locator('#research-goal').fill('准备切换学习空间'); await page.getByRole('button', { name: '创建学习空间', exact: true }).click(); await page.locator('#course-name').fill('研读隔离空间'); await page.getByRole('button', { name: '创建空间', exact: true }).click(); await expect(page.locator('#research-goal')).toHaveValue(''); await expect(page.locator('.agent-materials input')).toHaveCount(0)
  checks.push('未知证据拒收、修改目标撤销旧授权、取消不保存、离开页面和跨空间清理')
  await page.getByRole('tab', { name: '专题研读', exact: true }).focus(); await page.keyboard.press('Home'); await expect(page.getByRole('tab', { name: '检索对比', exact: true })).toBeFocused(); await page.keyboard.press('End'); await expect(page.getByRole('tab', { name: '专题研读', exact: true })).toBeFocused(); await page.reload(); await expect(page.getByRole('tab', { name: '专题研读', exact: true })).toHaveAttribute('aria-selected', 'true')
  checks.push('标签页方向键/Home/End导航、专题研读深链接刷新')
  expect(errors).toEqual([]); console.log(JSON.stringify({ checks, browserErrors: errors, note: '模型动作及文字为模拟；检索Worker、状态机、界面和笔记流程为实际运行。未评估真实模型研读质量。' }, null, 2))
} finally { await context.close(); await browser.close() }
