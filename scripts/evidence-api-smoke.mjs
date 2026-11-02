import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
let scenario='normal'
const upstream=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk
  const body=JSON.parse(raw)
  assert.equal(req.headers.authorization,'Bearer protocol-test-only')
  if(req.url==='/v1/rerank'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({results:[{index:scenario==='bad-rerank'?99:0,relevance_score:.8}]}));return}
  const tool=body.tool_choice?.function?.name
  let output
  if(tool){
    const data=JSON.parse(body.messages.at(-1).content)
    const evidenceIds=[scenario==='bad-id'?'S999-E1':scenario==='cross-source'?'S2-E1':'S1-E1']
    output=data.mode==='verify'?{claims:[{claim:scenario==='fabricated-claim'?'原回答没有出现的虚构句子':data.answer,status:'supported',reason:'协议测试对照输入资料判断。',evidenceIds}]}:{items:data.responses.map(item=>({questionId:item.question.id,category:'条件遗漏',target:'核对状态标记',reason:'作答与原始记录不一致。',action:'阅读原文后再进行复测。',evidenceIds}))}
  }else{assert.equal(body.model,'protocol-vision');assert.equal(body.enable_thinking,undefined);assert.ok(body.messages.at(-1).content.some(part=>part.type==='image_url'));output={transcription:'LOCAL_WAIT → LOCAL_READY',observations:'两个框由箭头连接。',uncertainty:''}}
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  const chunk=(delta,finish_reason=null)=>`data: ${JSON.stringify({id:'test',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})}\n\n`
  const args=JSON.stringify(output)
  if(tool){res.write(chunk({role:'assistant',tool_calls:[{index:0,id:'call',type:'function',function:{name:tool,arguments:''}}]}));for(let i=0;i<args.length;i+=60)res.write(chunk({tool_calls:[{index:0,function:{arguments:args.slice(i,i+60)}}]}));res.write(chunk({},'tool_calls'))}
  else{res.write(chunk({role:'assistant',content:args}));res.write(chunk({},'stop'))}
  res.end('data: [DONE]\n\n')
})
upstream.listen(0,'127.0.0.1');await once(upstream,'listening')
const app=spawn(process.execPath,['.output/server/index.mjs'],{env:{...process.env,PORT:'3198',NITRO_PORT:'3198',HOST:'127.0.0.1',NITRO_HOST:'127.0.0.1',NUXT_AI_API_KEY:'protocol-test-only',NUXT_AI_BASE_URL:`http://127.0.0.1:${upstream.address().port}/v1`,NUXT_AI_MODEL:'protocol-model',NUXT_AI_VISION_MODEL:'protocol-vision',NUXT_AI_RERANK_MODEL:'protocol-rerank'},stdio:['ignore','pipe','pipe']});app.stdout.resume();app.stderr.resume()
const sources=[{id:'a',documentId:'d',name:'协议记录',page:1,text:'流程状态的唯一标记为 LOCAL_READY，仅用于软件验证。'},{id:'b',documentId:'e',name:'其他记录',page:1,text:'其他记录不属于本题的诊断来源，请勿越界引用。'}]
const question={id:'q',kind:'short',stem:'写出记录中的状态标记',options:[],answer:'LOCAL_READY',explanation:'根据原始记录核对状态。',evidence:[{chunkId:'a',quote:sources[0].text}]}
const post=async(path,body)=>{const response=await fetch('http://127.0.0.1:3198/api/ai/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});return {status:response.status,text:await response.text()}}
const events=response=>response.text.split('\n\n').filter(frame=>frame.startsWith('data: ')).map(frame=>JSON.parse(frame.slice(6)))
try{
  let ready=false
  for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:3198/api/ai/status')).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,250))}
  assert.ok(ready)
  const verify={mode:'verify',answer:'流程状态为 LOCAL_READY。',sources}
  const checked=events(await post('investigate',verify));assert.ok(checked.some(e=>e.type==='done'));assert.equal(checked.find(e=>e.type==='result').output.claims[0].evidence[0].chunkId,'a');assert.ok(checked.some(e=>e.type==='progress'&&e.received>0))
  const diagnose={mode:'diagnose',sources,responses:[{question,answer:'LOCAL_STOP',verdict:'incorrect'}]}
  assert.equal(events(await post('investigate',diagnose)).find(e=>e.type==='result').output.items[0].questionId,'q')
  for(const name of ['bad-id','fabricated-claim']){scenario=name;const rejected=events(await post('investigate',verify));assert.ok(rejected.some(e=>e.type==='error'));assert.ok(!rejected.some(e=>e.type==='result'||e.type==='done'))}
  scenario='cross-source';const outside=events(await post('investigate',diagnose));assert.ok(outside.some(e=>e.type==='error'));assert.ok(!outside.some(e=>e.type==='result'))
  scenario='normal'
  const vision=events(await post('investigate',{mode:'vision',image:'data:image/png;base64,YQ=='}));assert.ok(vision.some(e=>e.type==='done'));assert.equal(vision.find(e=>e.type==='result').output.transcription,'LOCAL_WAIT → LOCAL_READY')
  assert.equal((await post('investigate',{...verify,sources:[sources[0],sources[0]]})).status,400)
  assert.equal((await post('investigate',{mode:'vision',image:'data:text/html;base64,YQ=='})).status,400)
  const rerankBody={query:'状态',documents:[sources[0].text],topN:1}
  assert.equal((await post('rerank',rerankBody)).status,200)
  scenario='bad-rerank';assert.equal((await post('rerank',rerankBody)).status,502)
  console.log('PASS: 生产接口协议验证：带依据核验与诊断、未知/越界依据拒收、原回答片段约束、视觉独立参数、重复来源/图片格式拒收、重排异常兜底。未调用真实模型。')
}finally{app.kill();upstream.closeAllConnections();upstream.close()}
