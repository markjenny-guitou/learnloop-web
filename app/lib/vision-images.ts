import { boxSchema,type VisionImage,type ImageBox } from '../../shared/multimodal'
async function encode(image:CanvasImageSource,width:number,height:number):Promise<{dataUrl:string;width:number;height:number}>{
  const scale=Math.min(1,1600/Math.max(width,height)),canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale))
  const context=canvas.getContext('2d');if(!context)throw new Error('当前浏览器无法处理图片')
  context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height)
  let dataUrl=canvas.toDataURL('image/jpeg',.88)
  if(dataUrl.length>2000000)dataUrl=canvas.toDataURL('image/jpeg',.65)
  if(dataUrl.length>2000000)throw new Error('压缩后图片仍过大，请缩小图片后上传')
  return {dataUrl,width:canvas.width,height:canvas.height}
}
export async function prepareVisionImage(file:File,id:string):Promise<VisionImage>{
  if(!/^image\/(png|jpeg|webp)$/.test(file.type) || !file.size || file.size>4*1024*1024)throw new Error('每张图片请使用 4MB 以内的 PNG、JPEG 或 WebP')
  const bitmap=await createImageBitmap(file).catch(()=>{throw new Error('图片无法解码，请检查文件格式')})
  try{if(bitmap.width*bitmap.height>16000000 || bitmap.width<16 || bitmap.height<16)throw new Error('图片尺寸请控制在1600万像素以内，宽高至少16像素');return {id,name:file.name.slice(0,180),...await encode(bitmap,bitmap.width,bitmap.height),origin:{x:0,y:0,w:1000,h:1000}}}finally{bitmap.close()}
}
export async function cropVisionImage(image:VisionImage,box:ImageBox):Promise<VisionImage>{
  boxSchema.parse(box)
  const bitmap=await createImageBitmap(await (await fetch(image.dataUrl)).blob())
  const x=Math.floor(box.x*bitmap.width/1000),y=Math.floor(box.y*bitmap.height/1000),w=Math.max(1,Math.min(bitmap.width-x,Math.round(box.w*bitmap.width/1000))),h=Math.max(1,Math.min(bitmap.height-y,Math.round(box.h*bitmap.height/1000)))
  let cropped:ImageBitmap|undefined
  try{if(w<16 || h<16)throw new Error('框选区域过小，请扩大后重试');cropped=await createImageBitmap(bitmap,x,y,w,h);return {...image,...await encode(cropped,w,h),origin:{x:x/bitmap.width*1000,y:y/bitmap.height*1000,w:w/bitmap.width*1000,h:h/bitmap.height*1000}}}finally{cropped?.close();bitmap.close()}
}
