import { z } from 'zod'
import { quizSourceSchema, validateEvidence, type QuizSource } from './quiz'
import { buildQuizEvidence } from './quiz-evidence'

export const boxSchema=z.object({x:z.number().min(0).max(1000),y:z.number().min(0).max(1000),w:z.number().positive().max(1000),h:z.number().positive().max(1000)}).refine(b=>b.x+b.w<=1000.01 && b.y+b.h<=1000.01,'区域超出图片边界')
export type ImageBox=z.infer<typeof boxSchema>
export const imageSchema=z.object({id:z.string().regex(/^I\d{1,4}$/),name:z.string().min(1).max(180),width:z.number().int().min(1).max(4096),height:z.number().int().min(1).max(4096),dataUrl:z.string().max(2200000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/),origin:boxSchema.default({x:0,y:0,w:1000,h:1000})})
export type VisionImage=z.infer<typeof imageSchema>
export const regionSchema=z.object({id:z.string().regex(/^R\d{1,3}$/),imageId:z.string().regex(/^I\d{1,4}$/),kind:z.enum(['text','formula','diagram','table','step','uncertain']),text:z.string().max(1800),description:z.string().max(700),box:boxSchema,uncertain:z.boolean()})
export type VisionRegion=z.infer<typeof regionSchema>
export const recognitionSchema=z.object({transcription:z.string().max(8000),observations:z.string().max(3000),uncertainty:z.union([z.string().max(1000),z.array(z.string().max(200)).max(5),z.null()]).transform(value=>Array.isArray(value)?value.join('\n'):value??''),regions:z.array(regionSchema).max(18).default([]),relations:z.array(z.object({from:z.string().regex(/^R\d{1,3}$/),to:z.string().regex(/^R\d{1,3}$/),kind:z.enum(['next','supports','conflicts','related','uncertain']),description:z.string().max(500)})).max(15).default([])})
export type Recognition=z.infer<typeof recognitionSchema>
const comparisonItem=z.object({claim:z.string().min(4).max(700),regionIds:z.array(z.string().min(1).max(100)).min(1).max(4).refine(ids=>new Set(ids).size===ids.length,'图片区域编号重复'),status:z.enum(['supported','conflict','insufficient','recognition_conflict']),reason:z.string().min(5).max(1200),evidenceIds:z.array(z.string().max(40)).max(3)})
export const comparisonModelSchema=z.object({checks:z.array(comparisonItem).min(1).max(8)})
export const comparisonSchema=z.object({checks:z.array(comparisonItem.omit({evidenceIds:true}).extend({evidence:z.array(z.object({chunkId:z.string().max(100),quote:z.string().min(8).max(400)})).max(3)})).min(1).max(8)})
export type Comparison=z.infer<typeof comparisonSchema>
export const anchorSchema=z.object({id:z.string().min(1).max(100),imageId:z.string().regex(/^I\d{1,4}$/),label:z.string().max(150),box:boxSchema})
export type VisualAnchor=z.infer<typeof anchorSchema>
export const multimodalInput=z.discriminatedUnion('mode',[
  z.object({mode:z.literal('recognize'),images:z.array(imageSchema).min(1).max(3),task:z.enum(['overview','steps','compare']).default('overview'),question:z.string().max(500).default('')}),
  z.object({mode:z.literal('compare'),images:z.array(imageSchema).min(1).max(3),confirmedText:z.string().min(4).max(12000),anchors:z.array(anchorSchema).min(1).max(21),sources:z.array(quizSourceSchema).min(1).max(10),question:z.string().max(500).default('')})
])
export function mapBox(box:ImageBox,origin:ImageBox):ImageBox{
  return {x:origin.x+box.x*origin.w/1000,y:origin.y+box.y*origin.h/1000,w:box.w*origin.w/1000,h:box.h*origin.h/1000}
}
export function boxInside(box:ImageBox,outer:ImageBox){return box.x>=outer.x-.01 && box.y>=outer.y-.01 && box.x+box.w<=outer.x+outer.w+.01 && box.y+box.h<=outer.y+outer.h+.01}
export function resolveRecognition(raw:unknown,images:VisionImage[]):Recognition{
  const result=recognitionSchema.parse(raw)
  if(new Set(result.regions.map(r=>r.id)).size!==result.regions.length)throw new Error('识别区域编号重复，请重试')
  result.regions=result.regions.map(region=>{const image=images.find(i=>i.id===region.imageId);if(!image)throw new Error('识别引用了不存在的图片');return {...region,box:boxSchema.parse(mapBox(region.box,image.origin))}})
  if(result.relations.some(r=>r.from===r.to || !result.regions.some(x=>x.id===r.from) || !result.regions.some(x=>x.id===r.to)))throw new Error('跨图关系引用了不存在的区域')
  return result
}
export function validateRecognition(raw:unknown,images:VisionImage[]):Recognition{
  const result=recognitionSchema.parse(raw)
  if(new Set(result.regions.map(r=>r.id)).size!==result.regions.length || result.regions.some(r=>!images.some(i=>i.id===r.imageId && boxInside(r.box,i.origin))) || result.relations.some(r=>r.from===r.to || !result.regions.some(x=>x.id===r.from) || !result.regions.some(x=>x.id===r.to)))throw new Error('图片区域与关系检查未通过')
  return result
}
export function resolveComparison(raw:unknown,text:string,anchors:VisualAnchor[],sources:QuizSource[]):Comparison{
  const output=comparisonModelSchema.parse(raw),catalog=buildQuizEvidence(sources)
  if(new Set(output.checks.map(c=>c.claim)).size!==output.checks.length)throw new Error('查证结论重复')
  return {checks:output.checks.map(({evidenceIds,...item})=>{
    if(!text.includes(item.claim) || item.regionIds.some(id=>!anchors.some(a=>a.id===id)))throw new Error('查证内容或图片定位不属于本次确认范围')
    const evidence=[...new Set(evidenceIds)].map(id=>{const entry=catalog.find(e=>e.id===id);if(!entry)throw new Error('查证选择了不存在的原文依据');return {chunkId:entry.chunkId,quote:entry.quote}})
    if(['supported','conflict'].includes(item.status) && !evidence.length)throw new Error('支持或冲突判断必须附原文依据')
    return {...item,evidence}
  })}
}
export function validateComparison(raw:unknown,text:string,anchors:VisualAnchor[],sources:QuizSource[]):Comparison{
  const result=comparisonSchema.parse(raw)
  if(new Set(result.checks.map(c=>c.claim)).size!==result.checks.length)throw new Error('查证结论重复')
  for(const c of result.checks)if(!text.includes(c.claim) || c.regionIds.some(id=>!anchors.some(a=>a.id===id)) || ['supported','conflict'].includes(c.status) && !c.evidence.length || c.evidence.length && !validateEvidence(c.evidence,sources))throw new Error('图文查证的原句、区域或原文检查未通过')
  return result
}
