import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
let scenario = 'normal', requests = 0
const plan = { title: '软件协议研读', questions: [{ id: 'Q1', question: '初始状态是什么？', purpose: '查找起点' }, { id: 'Q2', question: '终止条件是什么？', purpose: '核查缺口' }] }
const upstream = createServer(async (req, res) => {
  let raw = ''; for await (const part of req) raw += part
  const body = JSON.parse(raw); requests++
  assert.equal(req.headers.authorization, 'Bearer protocol-test-only'); assert.equal(body.tool_choice, 'required'); assert.equal(body.enable_thinking, false)
  const data = JSON.parse(body.messages[1].content), tools = body.tools.map(t => t.function.name)
  let name, input
  if (tools.includes('planResearch')) { name = 'planResearch'; input = plan; assert.deepEqual(tools, ['planResearch']) }
  else if (scenario === 'early-finish' || body.messages.at(-1).role === 'tool') {
    name = 'finishResearch'; input = { findings: [{ questionId: 'Q1', status: 'supported', conclusion: '按原文确认起点。', evidenceIds: [scenario === 'bad-evidence' ? 'E99' : 'E1'], gap: '' }, { questionId: 'Q2', status: 'insufficient', conclusion: '没有终止记录。', evidenceIds: [], gap: '缺少终止条件原文。' }] }
    if (scenario !== 'early-finish') { assert.equal(body.messages.at(-1).role, 'tool'); assert.equal(body.messages.at(-2).tool_calls[0].function.name, 'searchResearchMaterials') }
  } else { name = 'searchResearchMaterials'; input = { questionId: scenario === 'unknown-question' ? 'Q3' : 'Q1', query: 'LOCAL_WAIT', reason: '定位起点原文' }; assert.equal(data.confirmedPlan.title, plan.title) }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const frame = (delta, finish_reason = null) => `data: ${JSON.stringify({ id: 'protocol', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`
  const args = JSON.stringify(input)
  res.write(frame({ role: 'assistant', tool_calls: [{ index: 0, id: 'call-protocol', type: 'function', function: { name, arguments: '' } }] }))
  for (let i = 0; i < args.length; i += 50) res.write(frame({ tool_calls: [{ index: 0, function: { arguments: args.slice(i, i + 50) } }] }))
  res.write(frame({}, 'tool_calls')); res.end('data: [DONE]\n\n')
})
upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening')
const app = spawn(process.execPath, ['.output/server/index.mjs'], { env: { ...process.env, PORT: '3195', NITRO_PORT: '3195', HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1', NUXT_AI_API_KEY: 'protocol-test-only', NUXT_AI_BASE_URL: `http://127.0.0.1:${upstream.address().port}/v1`, NUXT_AI_MODEL: 'protocol-model' }, stdio: ['ignore', 'pipe', 'pipe'] }); app.stdout.resume(); app.stderr.resume()
const body = { mode: 'plan', goal: '核查软件状态记录', documents: [{ id: 'doc', name: '协议' }], steps: [] }
const step = (id, q, evidence) => ({ id, input: { questionId: q, query: q === 'Q1' ? 'LOCAL_WAIT' : 'LOCAL_DONE', reason: '查找状态记录' }, output: { evidence, elapsedMs: 8, strategy: 'lexical', reranked: false, notes: ['无可用向量'] } })
const evidence = { id: 'E1', chunkId: 'c', documentId: 'doc', name: '协议', page: 1, quote: 'LOCAL_WAIT' }
const research = { ...body, mode: 'research', plan, steps: [] }, completed = { ...research, steps: [step('a', 'Q1', [evidence]), step('b', 'Q2', [])] }
const post = async input => { const r = await fetch('http://127.0.0.1:3195/api/ai/research', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(20000) }); return { status: r.status, events: (await r.text()).split('\n\n').filter(f => f.startsWith('data: ')).map(f => JSON.parse(f.slice(6))) } }
const rejected = response => { assert.ok(response.events.some(e => e.type === 'error')); assert.ok(!response.events.some(e => e.type === 'result' || e.type === 'done')) }
try {
  let ready = false; for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:3195/api/ai/status')).ok) { ready = true; break } } catch {} await new Promise(r => setTimeout(r, 250)) } assert.ok(ready)
  const p = await post(body); assert.equal(p.events.find(e => e.type === 'result').output.name, 'planResearch'); assert.ok(p.events.some(e => e.type === 'progress' && e.received > 0))
  assert.equal((await post(research)).events.find(e => e.type === 'result').output.name, 'searchResearchMaterials')
  assert.equal((await post(completed)).events.find(e => e.type === 'result').output.name, 'finishResearch')
  for (const name of ['early-finish', 'bad-evidence', 'unknown-question']) { scenario = name; rejected(await post(name === 'bad-evidence' ? completed : research)) }
  const before = requests
  assert.equal((await post({ ...research, plan: undefined })).status, 400)
  assert.equal((await post({ ...completed, documents: [{ id: 'other', name: '其他' }] })).status, 400)
  assert.equal((await post({ ...completed, steps: [completed.steps[0], completed.steps[0]] })).status, 400)
  assert.equal((await post({ ...body, documents: [body.documents[0], body.documents[0]] })).status, 400)
  assert.equal(requests, before)
  console.log('PASS: 专题研读生产接口：真实SDK工具协议、流式参数、规划/检索/结束分阶段、历史工具结果、缺少计划/提前结束/越界来源/未知证据/重复调用拒收。模型为本地协议服务。')
} finally { app.kill(); upstream.closeAllConnections(); upstream.close() }
