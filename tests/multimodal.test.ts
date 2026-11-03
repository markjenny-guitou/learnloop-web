import {describe,it,expect} from 'vitest'
import {boxSchema,mapBox,resolveRecognition,validateRecognition,resolveComparison,validateComparison,type VisionImage} from '../shared/multimodal'
const image:VisionImage={id:'I1',name:'protocol.png',width:200,height:100,dataUrl:'data:image/png;base64,YQ==',origin:{x:100,y:200,w:500,h:400}}
const region={id:'R1',imageId:'I1',kind:'step',text:'LOCAL_READY',description:'右侧状态框',box:{x:200,y:100,w:400,h:300},uncertain:false}
const recognition={transcription:'流程状态为 LOCAL_READY',observations:'右侧状态框由箭头连接',uncertainty:'',regions:[region],relations:[]}
const sources=[{id:'s1',documentId:'d1',name:'protocol',page:1,text:'唯一有效状态为 LOCAL_READY，此记录用于验证流程。'}]
const anchors=[{id:'R1',imageId:'I1',label:'状态框',box:{x:0,y:0,w:1000,h:1000}}]
const check={claim:'流程状态为 LOCAL_READY',regionIds:['R1'],status:'supported',reason:'原记录与确认文字一致。',evidenceIds:['S1-E1']}
describe('视觉定位与多模态证据',()=>{
  it('局部坐标映射回整图，保留精度且不重复映射',()=>{
    expect(mapBox(region.box,image.origin)).toEqual({x:200,y:240,w:200,h:120})
    const output=resolveRecognition(recognition,[image])
    expect(output.regions[0]!.box).toEqual({x:200,y:240,w:200,h:120})
    expect(validateRecognition(output,[image])).toEqual(output)
  })
  it('拒绝越界区域、重复编号、未知图片和不存在的关联节点',()=>{
    expect(()=>boxSchema.parse({x:900,y:0,w:200,h:100})).toThrow()
    expect(()=>resolveRecognition({...recognition,regions:[region,region]},[image])).toThrow()
    expect(()=>resolveRecognition({...recognition,regions:[{...region,imageId:'I2'}]},[image])).toThrow()
    expect(()=>resolveRecognition({...recognition,relations:[{from:'R1',to:'R9',kind:'next',description:'无效关联'}]},[image])).toThrow()
    expect(resolveRecognition({...recognition,regions:[]},[image]).regions).toEqual([])
    expect(resolveRecognition({...recognition,uncertainty:['字符待确认','位置待复核']},[image]).uncertainty).toBe('字符待确认\n位置待复核')
    expect(resolveRecognition({...recognition,uncertainty:null},[image]).uncertainty).toBe('')
  })
  it('图文判断必须引用确认原句、真实区域和原文；支持不能空引用',()=>{
    const output=resolveComparison({checks:[check]},recognition.transcription,anchors,sources)
    expect(output.checks[0]!.evidence[0]!.quote).toBe(sources[0]!.text)
    expect(validateComparison(output,recognition.transcription,anchors,sources)).toEqual(output)
    for(const bad of [{...check,regionIds:['R9']},{...check,claim:'原句中没有出现的结论'},{...check,evidenceIds:['S9-E1']},{...check,evidenceIds:[]},{...check,regionIds:['R1','R1']}])expect(()=>resolveComparison({checks:[bad]},recognition.transcription,anchors,sources)).toThrow()
  })
  it('识别待修正与依据不足可无资料引文，客户端继续拒绝伪造引文',()=>{
    const output=resolveComparison({checks:[{...check,status:'recognition_conflict',evidenceIds:[]}]},recognition.transcription,anchors,sources)
    expect(output.checks[0]!.evidence).toEqual([])
    expect(()=>validateComparison({checks:[{...output.checks[0],status:'supported',evidence:[{chunkId:'s1',quote:'这段文字不在原记录中'}]}]},recognition.transcription,anchors,sources)).toThrow()
  })
})
