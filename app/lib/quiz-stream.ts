export async function requestQuiz(body: unknown, signal: AbortSignal, onProgress: (received:number)=>void, endpoint = '/api/ai/quiz'): Promise<unknown> {
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal})
  if(!response.ok || !response.body)throw new Error(response.status===503?'所需模型能力尚未配置，请在设置中检查模型服务。':response.status===429?'请求较频繁，请稍后重试。':'模型请求失败，请检查配置与网络。')
  const reader=response.body.getReader();const decoder=new TextDecoder();let buffer='';let result:unknown;let doneMarker=false
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break
      buffer+=decoder.decode(value,{stream:true});const frames=buffer.split('\n\n');buffer=frames.pop()??''
      for(const frame of frames){
        if(!frame.startsWith('data: '))continue
        const event=JSON.parse(frame.slice(6))
        if(event.type==='progress')onProgress(event.received)
        if(event.type==='result')result=event.output
        if(event.type==='error')throw new Error(event.message)
        if(event.type==='done')doneMarker=true
      }
    }
    if(!doneMarker || result===undefined)throw new Error('连接提前结束，未保存不完整结果，请重试。')
    return result
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
