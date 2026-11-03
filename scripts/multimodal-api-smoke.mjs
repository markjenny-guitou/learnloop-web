import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
let scenario='normal'
const upstream=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw),parts=body.messages.at(-1).content,data=JSON.parse(parts[0].text)
  assert.equal(req.headers.authorization,'Bearer protocol-test-only');assert.equal(body.enable_thinking,undefined);assert.equal(body.tools,undefined);assert.deepEqual(body.response_format,{type:'json_object'});assert.ok(parts.some(p=>p.type==='image_url'))
  const output=data.confirmedText?{checks:[{claim:scenario==='bad-claim'?'原文没有出现的虚构转写':data.confirmedText,regionIds:[data.anchors[0].id],status:'supported',reason:'根据图像和资料核对状态。',evidenceIds:[scenario==='bad-evidence'?'S99-E1':data.evidenceCatalog[0].id]}]}:{transcription:'流程状态为 LOCAL_READY',observations:'状态框之间有箭头',uncertainty:'',regions:[{id:'R1',imageId:data.images[0].id,kind:'step',text:'LOCAL_READY',description:'状态框',box:scenario==='bad-box'?{x:900,y:0,w:200,h:100}:{x:100,y:200,w:400,h:300},uncertain:false}],relations:[]}
  res.writeHead(200,{'Content-Type':'text/event-stream'});const chunk=(delta,finish_reason=null)=>`data: ${JSON.stringify({id:'test',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})}\n\n`;const text=JSON.stringify(output);for(let i=0;i<text.length;i+=70)res.write(chunk({content:text.slice(i,i+70)}));res.write(chunk({},'stop'));res.end('data: [DONE]\n\n')
})
upstream.listen(0,'127.0.0.1');await once(upstream,'listening')
const app=spawn(process.execPath,['.output/server/index.mjs'],{env:{...process.env,PORT:'3196',NITRO_PORT:'3196',HOST:'127.0.0.1',NITRO_HOST:'127.0.0.1',NUXT_AI_API_KEY:'protocol-test-only',NUXT_AI_BASE_URL:`http://127.0.0.1:${upstream.address().port}/v1`,NUXT_AI_VISION_MODEL:'protocol-vision'},stdio:['ignore','pipe','pipe']});app.stdout.resume();app.stderr.resume()
const image={id:'I1',name:'protocol.png',width:640,height:320,dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU1sAAAAASUVORK5CYII=',origin:{x:100,y:200,w:500,h:400}}
const sources=[{id:'source',documentId:'doc',name:'协议',page:1,text:'流程状态唯一标记是 LOCAL_READY，按原记录核对。'}]
const post=async body=>{const r=await fetch('http://127.0.0.1:3196/api/ai/multimodal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});return {status:r.status,text:await r.text()}}
const events=r=>r.text.split('\n\n').filter(f=>f.startsWith('data: ')).map(f=>JSON.parse(f.slice(6)))
try{
  let ready=false;for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:3196/api/ai/status')).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,250))}assert.ok(ready)
  const recognition=events(await post({mode:'recognize',images:[image]})),result=recognition.find(e=>e.type==='result').output;assert.deepEqual(result.regions[0].box,{x:150,y:280,w:200,h:120});assert.ok(recognition.some(e=>e.type==='done'));assert.ok(recognition.some(e=>e.type==='progress'))
  const compare={mode:'compare',images:[image],confirmedText:result.transcription,anchors:[{id:'R1',imageId:'I1',label:'状态框',box:result.regions[0].box}],sources}
  const checked=events(await post(compare));assert.equal(checked.find(e=>e.type==='result').output.checks[0].evidence[0].quote,sources[0].text)
  for(const name of ['bad-box','bad-evidence','bad-claim']){scenario=name;const rejected=events(await post(name==='bad-box'?{mode:'recognize',images:[image]}:compare));assert.ok(rejected.some(e=>e.type==='error'));assert.ok(!rejected.some(e=>e.type==='result'||e.type==='done'))}
  scenario='normal'
  assert.equal((await post({mode:'recognize',images:[{...image,dataUrl:'data:image/png;base64,YQ=='}]})).status,400)
  assert.equal((await post({...compare,anchors:[{...compare.anchors[0],box:{x:0,y:0,w:1000,h:1000}}]})).status,400)
  assert.equal((await post({mode:'recognize',images:[image,image,image,image]})).status,400)
  console.log('PASS: 多模态生产协议：实际图片消息、独立视觉参数、裁剪坐标映射、图文证据回填、越界/伪造/错误图片拒收。使用本地协议服务。')
}finally{app.kill();upstream.closeAllConnections();upstream.close()}
