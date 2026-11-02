import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
// Isolated protocol server; no provider credentials or teaching content are used.
let toolFailure = 0
let embeddingFailure = 0
let invalidEvidence = false
const calls = []
const upstream=createServer(async(req,res)=>{
  let text='';for await(const chunk of req)text+=chunk
  const body=JSON.parse(text)
  calls.push({url:req.url,body})
  const fail = code => {res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'PRIVATE_UPSTREAM_DETAILS',type:'test_error',code:String(code)}}))}
  if(req.headers.authorization!=='Bearer protocol-test-only'){fail(401);return}
  if(req.url==='/v1/embeddings'){
    if(embeddingFailure){fail(embeddingFailure);return}
    if(body.encoding_format!=='float' || body.model!=='BAAI/bge-m3'){fail(400);return}
    res.writeHead(200,{'Content-Type':'application/json'})
    res.end(JSON.stringify({object:'list',data:body.input.map((_,index)=>({object:'embedding',index,embedding:[0.1,0.2,0.3,0.4]})),model:body.model,usage:{prompt_tokens:1,total_tokens:1}}));return
  }
  if(toolFailure){fail(toolFailure);return}
  if(body.enable_thinking!==false){fail(400);return}
  const tool=body.tool_choice?.function?.name
  let output
  if(tool==='checkConnection')output={ready:true}
  else {
    const data=JSON.parse(body.messages.at(-1).content)
    if(tool==='submitQuiz' && body.tools[0].function.parameters.properties.questions.maxItems!==data.settings.count){fail(400);return}
    const evidenceIds=invalidEvidence?['S999-E1']:[data.sources[0].evidenceCatalog[0].id]
    output=tool==='submitQuiz'?{status:'ready',note:'仅验证协议',questions:[{kind:'single',stem:'请选择流程记录中出现的状态标记',options:['LOCAL_READY','LOCAL_WAIT','LOCAL_STOP','LOCAL_SKIP'],answer:'A',explanation:'对照流程中的状态文本进行核对。',evidenceIds}]}:{reviews:[{questionId:data.responses[0].question.id,verdict:'partial',feedback:'仅用于协议响应与数据结构验证。',evidenceIds}]}
  }
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  const chunk=(delta,finish_reason=null)=>`data: ${JSON.stringify({id:'protocol-check',object:'chat.completion.chunk',created:1,model:'protocol-model',choices:[{index:0,delta,finish_reason}]})}\n\n`
  res.write(chunk({role:'assistant',tool_calls:[{index:0,id:'call-protocol',type:'function',function:{name:tool,arguments:''}}]}))
  const args=JSON.stringify(output)
  for(let i=0;i<args.length;i+=80)res.write(chunk({tool_calls:[{index:0,function:{arguments:args.slice(i,i+80)}}]}))
  res.write(chunk({},'tool_calls'));res.end('data: [DONE]\n\n')
})
upstream.listen(0,'127.0.0.1');await once(upstream,'listening')
const port=upstream.address().port
const server=spawn(process.execPath,['.output/server/index.mjs'],{env:{...process.env,PORT:'3197',NITRO_PORT:'3197',HOST:'127.0.0.1',NITRO_HOST:'127.0.0.1',NUXT_AI_API_KEY:'protocol-test-only',NUXT_AI_BASE_URL:`http://127.0.0.1:${port}/v1/`,NUXT_AI_MODEL:'protocol-model',NUXT_AI_EMBEDDING_MODEL:'BAAI/bge-m3'},stdio:['ignore','pipe','pipe']})
server.stdout.resume();server.stderr.resume()
try{
  let ready=false
  for(let n=0;n<60;n++){try{const response=await fetch('http://127.0.0.1:3197/api/ai/status');if((await response.json()).configured){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,250))}
  if(!ready)throw new Error('Protocol app failed to start')
  const settings={count:1,kind:'single',difficulty:'基础理解',target:''}
  const sources=[{id:'chunk-test',documentId:'doc-test',name:'协议占位',page:1,text:'流程记录的唯一状态是 LOCAL_READY，此标记仅用于软件验证，不属于教学素材。'}]
  const call=async body=>{const response=await fetch('http://127.0.0.1:3197/api/ai/quiz',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const text=await response.text();if(!response.ok)throw new Error('Route status: '+response.status);const events=text.split('\n\n').filter(f=>f.startsWith('data: ')).map(f=>JSON.parse(f.slice(6)));if(events.some(e=>e.type==='error') || !events.some(e=>e.type==='done'))throw new Error('Structured stream failed: '+JSON.stringify(events));if(!events.some(e=>e.type==='progress'&&e.received>0))throw new Error('Missing real tool-input progress');return events.find(e=>e.type==='result').output}
  const generated=await call({mode:'generate',settings,sources})
  if(generated.questions.length!==1)throw new Error('Generation output missing')
  assert.equal(generated.questions[0].evidence[0].chunkId,'chunk-test')
  assert.equal(generated.questions[0].evidence[0].quote,sources[0].text)
  const reviewed=await call({mode:'review',settings,sources,responses:[{question:{...generated.questions[0],id:'q-test',kind:'short',options:[]},answer:'协议测试作答'}]})
  if(reviewed.reviews[0].questionId!=='q-test')throw new Error('Review output missing')
  invalidEvidence=true
  const rejectedResponse=await fetch('http://127.0.0.1:3197/api/ai/quiz',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:'generate',settings,sources})})
  const rejectedEvents=(await rejectedResponse.text()).split('\n\n').filter(frame=>frame.startsWith('data: ')).map(frame=>JSON.parse(frame.slice(6)))
  assert.ok(rejectedEvents.some(event=>event.type==='error'&&event.message.includes('不存在的原文依据编号')))
  assert.ok(!rejectedEvents.some(event=>event.type==='result'||event.type==='done'))
  invalidEvidence=false
  const post=async path=>{const response=await fetch('http://127.0.0.1:3197'+path,{method:'POST',signal:AbortSignal.timeout(40000)});return {status:response.status,data:await response.json()}}
  const connected=await post('/api/ai/check')
  assert.equal(connected.status,200);assert.equal(connected.data.results.length,2)
  assert.ok(connected.data.results.every(item=>item.ok))
  assert.ok(connected.data.results.find(item=>item.capability==='embedding').message.includes('4 维'))
  toolFailure=401
  const denied=await post('/api/ai/check')
  assert.equal(denied.data.results.find(item=>item.capability==='tools').ok,false)
  assert.match(denied.data.results.find(item=>item.capability==='tools').message,/密钥/)
  assert.equal(denied.data.results.find(item=>item.capability==='embedding').ok,true)
  assert.ok(!JSON.stringify(denied).includes('PRIVATE_UPSTREAM_DETAILS'))
  toolFailure=0;embeddingFailure=404
  const missing=await post('/api/ai/check')
  assert.equal(missing.data.results.find(item=>item.capability==='tools').ok,true)
  assert.match(missing.data.results.find(item=>item.capability==='embedding').message,/模型不存在/)
  const callCount=calls.length
  assert.equal((await post('/api/ai/check')).status,429)
  assert.equal(calls.length,callCount)
  embeddingFailure=0
  const embedded=await fetch('http://127.0.0.1:3197/api/ai/embeddings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({texts:['LOCAL_VECTOR_A','LOCAL_VECTOR_B']})})
  assert.equal(embedded.status,200);assert.equal((await embedded.json()).embeddings.length,2)
  assert.ok(calls.every(call=>!call.url.includes('//')))
  console.log('PASS: 生产接口兼容协议：结构化出题/点评、流式工具调用、浮点向量、独立故障、错误脱敏和连接测试限流。仅本地协议验证，未调用真实供应商。')
}finally{server.kill();await new Promise(resolve=>upstream.close(resolve));upstream.closeAllConnections()}
