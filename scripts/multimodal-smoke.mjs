import {chromium,expect} from '@playwright/test'
import {mkdir} from 'node:fs/promises'
await mkdir('artifacts/multimodal',{recursive:true})
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true})
const context=await browser.newContext({viewport:{width:1440,height:1080}}),page=await context.newPage(),errors=[],checks=[]
page.on('pageerror',e=>errors.push(e.message))
const fixture=await context.newPage();await fixture.setViewportSize({width:640,height:320});await fixture.setContent('<body style="background:white;font:25px Arial;padding:25px"><h3>Software protocol</h3><p style="border:2px solid;padding:20px">LOCAL_WAIT → LOCAL_READY</p></body>');const png=await fixture.screenshot();await fixture.close()
const file=name=>({name,mimeType:'image/png',buffer:png}),sse=output=>({contentType:'text/event-stream',body:`data: ${JSON.stringify({type:'result',output})}\n\ndata: {"type":"done"}\n\n`})
let lastRecognition,lastComparison,bad=false,recognitionCalls=0
await context.route('**/api/ai/status',r=>r.fulfill({json:{configured:true,model:'TEST',embeddingModel:'TEST_EMBED',visionModel:'TEST_VISION'}}))
await context.route('**/api/ai/embeddings',r=>r.fulfill({json:{embeddings:r.request().postDataJSON().texts.map(()=>[1,0,0])}}))
await context.route('**/api/ai/multimodal',r=>{
  const body=r.request().postDataJSON()
  if(body.mode==='recognize'){
    recognitionCalls++;lastRecognition=body
    const regions=body.images.map((image,index)=>({id:`R${index+1}`,imageId:bad?'I99':image.id,kind:'step',text:'LOCAL_READY',description:'状态标记区域',box:{x:image.origin.x+image.origin.w*.1,y:image.origin.y+image.origin.h*.2,w:image.origin.w*.5,h:image.origin.h*.4},uncertain:index===1}))
    return r.fulfill(sse({transcription:'流程状态为 LOCAL_READY',observations:'状态框之间存在连接箭头。',uncertainty:'协议测试，定位为模拟结果。',regions,relations:regions.length>1?[{from:'R1',to:'R2',kind:'next',description:'两张状态记录存在前后关系。'}]:[]}))
  }
  lastComparison=body
  return r.fulfill(sse({checks:[{claim:'流程状态为 LOCAL_READY',regionIds:[body.anchors[0].id],status:'recognition_conflict',reason:'模拟图片与确认文字存在差异，应先修正识别。',evidence:[]}]}))
})
try{
  await page.goto('http://127.0.0.1:3000/?view=materials',{waitUntil:'domcontentloaded'})
  await page.getByRole('button',{name:'上传资料',exact:true}).click();await page.locator('input[type=file]').setInputFiles({name:'协议原文.md',mimeType:'text/markdown',buffer:Buffer.from('流程状态的唯一标记为 LOCAL_READY，此文件仅用于软件测试。')});await page.locator('.consent-checkbox input').check();await page.getByRole('button',{name:'添加到学习空间',exact:true}).click();await expect(page.locator('.file-table-row')).toHaveCount(1)
  await page.getByRole('button',{name:'证据实验室',exact:true}).click();await page.getByRole('tab',{name:'图片研学',exact:true}).click()
  await page.locator('#study-image').setInputFiles([file('page-a.png'),file('page-b.png')]);await expect(page.locator('.vision-thumbnail')).toHaveCount(2)
  await page.locator('#study-image').setInputFiles([file('extra-a.png'),file('extra-b.png')]);await expect(page.locator('.vision-input .research-error')).toContainText('最多3张');await expect(page.locator('.vision-thumbnail')).toHaveCount(2)
  await page.getByLabel(/同意将这张图片发送/).check();await page.getByRole('button',{name:'识别图片内容',exact:true}).click();await expect(page.locator('.vision-region-list .research-result')).toHaveCount(2);expect(lastRecognition.images).toHaveLength(2);expect(lastRecognition.images[0].dataUrl.startsWith('data:image/jpeg')).toBe(true)
  await page.locator('.vision-region-list .research-result').nth(1).click();await expect(page.getByRole('button',{name:'查看图片 I2',exact:true})).toHaveAttribute('aria-pressed','true');await expect(page.locator('.vision-region.selected')).toHaveCount(1)
  await page.getByRole('button',{name:'放大查看',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button',{name:'框选局部',exact:true}).click();const rect=await page.locator('.vision-frame').boundingBox();await page.mouse.move(rect.x+rect.width*.2,rect.y+rect.height*.2);await page.mouse.down();await page.mouse.move(rect.x+rect.width*.75,rect.y+rect.height*.8,{steps:5});await page.mouse.up()
  await page.getByRole('spinbutton',{name:'框选左侧坐标',exact:true}).fill('150')
  await page.getByRole('button',{name:'重识别框选区域',exact:true}).click();await expect(page.locator('.vision-output .research-notice').first()).toContainText('I2 框选区域');expect(lastRecognition.images).toHaveLength(1);expect(lastRecognition.images[0].origin.w).toBeLessThan(1000);expect(lastRecognition.images[0].width).toBeLessThan(640)
  const oldText=await page.locator('#image-transcription').inputValue();bad=true;await page.getByRole('button',{name:'识别图片内容',exact:true}).click();await expect(page.locator('.vision-input .research-error')).toContainText('图片区域与关系检查未通过');expect(await page.locator('#image-transcription').inputValue()).toBe(oldText);bad=false
  checks.push('多图限额、本地压缩、区域联动、弹窗键盘、鼠标框选、坐标键盘编辑、局部传输及无效区域拒收')
  await page.locator('#image-materials').selectOption({index:0});await page.getByLabel('我已核对识别结果，并确认所选资料可发送给模型用于查证').check();await page.getByRole('button',{name:'检索核对依据',exact:true}).click();await page.getByRole('button',{name:'核验主要结论',exact:true}).click();await expect(page.locator('.claim-report')).toContainText('识别待修正');expect(lastComparison.images).toHaveLength(1);expect(lastComparison.images[0].origin.w).toBeLessThan(1000);expect(lastComparison.sources).toHaveLength(1)
  await page.locator('.visual-links button').first().click();await expect(page.locator('.vision-region.selected')).toHaveCount(1)
  await page.getByRole('button',{name:'保存研学记录到笔记',exact:true}).click();await expect(page.getByRole('button',{name:'研学记录已保存',exact:true})).toBeDisabled()
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await page.screenshot({path:'artifacts/multimodal/workbench-desktop.png',fullPage:true,animations:'disabled'})
  await page.setViewportSize({width:390,height:844});await expect.poll(()=>page.locator('.sidebar').evaluate(e=>e.getBoundingClientRect().right)).toBeLessThanOrEqual(1);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await page.screenshot({path:'artifacts/multimodal/workbench-mobile.png',fullPage:true,animations:'disabled'})
  await page.locator('#image-transcription').fill('流程状态为 LOCAL_READY，已人工修正');await expect(page.locator('.claim-report')).toHaveCount(0);await expect(page.getByLabel('我已核对识别结果，并确认所选资料可发送给模型用于查证')).not.toBeChecked()
  checks.push('原图与资料共同发送、识别冲突单独标记、回到图片区域、保存文字笔记、修改后旧结果失效、手机布局')
  await page.setViewportSize({width:1440,height:1080});await page.getByRole('button',{name:'我的笔记',exact:true}).click();await expect(page.locator('.note-card')).toHaveCount(1);await expect(page.locator('.note-card')).toContainText('原图未保存');await expect(page.locator('.note-card img')).toHaveCount(0)
  await page.getByRole('button',{name:'证据实验室',exact:true}).click();await page.getByRole('tab',{name:'图片研学',exact:true}).click();await expect(page.locator('.vision-thumbnail')).toHaveCount(0)
  await page.locator('#study-image').setInputFiles(file('clipboard.png'));await expect(page.locator('.vision-thumbnail')).toHaveCount(1)
  const dataUrl=await page.locator('.vision-thumbnail img').getAttribute('src');await page.locator('.vision-paste').evaluate(async(el,url)=>{const blob=await(await fetch(url)).blob();const dt=new DataTransfer();dt.items.add(new File([blob],'pasted.jpg',{type:blob.type}));el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))},dataUrl);await expect(page.locator('.vision-thumbnail')).toHaveCount(2)
  await page.getByRole('button',{name:'创建学习空间',exact:true}).click();await page.locator('#course-name').fill('图像隔离空间');await page.getByRole('button',{name:'创建空间',exact:true}).click();await expect(page.locator('.vision-thumbnail')).toHaveCount(0);await expect(page.locator('#image-transcription')).toHaveValue('')
  checks.push('笔记仅保存文字和依据、离开模块清除图片、粘贴截图、切换空间清理数据')
  expect(errors).toEqual([]);console.log(JSON.stringify({checks,recognitionCalls,browserErrors:errors,note:'视觉与语义结果均为协议模拟，不代表真实模型定位准确率'},null,2))
}finally{await context.close();await browser.close()}
