<script setup lang="ts">
import type {VisionImage,VisionRegion,ImageBox} from '../../shared/multimodal'
const props=defineProps<{image:VisionImage;regions:VisionRegion[];selected?:string;crop?:ImageBox;disabled:boolean}>()
const emit=defineEmits<{'update:crop':[box:ImageBox|undefined];select:[id:string]}>()
const frame=ref<HTMLElement>(),drawing=ref(false),zoom=ref(false)
let start:{x:number;y:number;pointer:number}|undefined
const names={x:'左侧',y:'顶部',w:'宽度',h:'高度'}
const point=(event:PointerEvent)=>{const rect=frame.value!.getBoundingClientRect();return {x:Math.max(0,Math.min(1000,(event.clientX-rect.left)/rect.width*1000)),y:Math.max(0,Math.min(1000,(event.clientY-rect.top)/rect.height*1000))}}
function down(event:PointerEvent){if(!drawing.value || props.disabled || event.button!==0)return;const p=point(event);start={...p,pointer:event.pointerId};frame.value?.setPointerCapture(event.pointerId);emit('update:crop',{x:Math.min(p.x,999),y:Math.min(p.y,999),w:1,h:1})}
function move(event:PointerEvent){if(!start || event.pointerId!==start.pointer)return;const p=point(event);const x=Math.min(start.x,p.x,999),y=Math.min(start.y,p.y,999);emit('update:crop',{x,y,w:Math.max(1,Math.abs(p.x-start.x)),h:Math.max(1,Math.abs(p.y-start.y))})}
function end(event:PointerEvent){if(start?.pointer!==event.pointerId)return;start=undefined;drawing.value=false;if(frame.value?.hasPointerCapture(event.pointerId))frame.value.releasePointerCapture(event.pointerId)}
const style=(box:ImageBox)=>({left:`${box.x/10}%`,top:`${box.y/10}%`,width:`${box.w/10}%`,height:`${box.h/10}%`})
function coordinate(key:keyof ImageBox,event:Event){const box={...(props.crop??{x:0,y:0,w:1000,h:1000})};box[key]=Math.max(key==='x'||key==='y'?0:1,Math.min(1000,Number((event.target as HTMLInputElement).value)||0));box.x=Math.min(999,box.x);box.y=Math.min(999,box.y);box.w=Math.min(box.w,1000-box.x);box.h=Math.min(box.h,1000-box.y);emit('update:crop',box)}
</script>
<template>
  <div class="vision-canvas"><div class="vision-canvas-tools"><strong>{{image.id}} · {{image.name}}</strong><div><button class="text-button" :aria-pressed="drawing" :disabled="disabled" @click="drawing=!drawing">{{drawing?'结束框选':'框选局部'}}</button><button class="text-button" @click="zoom=true">放大查看</button><button v-if="crop" class="text-button" :disabled="disabled" @click="emit('update:crop',undefined)">清除框选</button></div></div>
    <div ref="frame" class="vision-frame" :class="{'is-drawing':drawing}" @pointerdown="down" @pointermove="move" @pointerup="end" @pointercancel="end"><img :src="image.dataUrl" :alt="`${image.id}，${image.name}`" draggable="false"/><button v-for="region in regions" :key="region.id" class="vision-region" :class="{selected:selected===region.id,uncertain:region.uncertain}" :style="style(region.box)" :disabled="disabled || drawing" :aria-label="`定位区域 ${region.id}：${region.text.slice(0,45)||region.description.slice(0,45)}`" :aria-pressed="selected===region.id" @pointerdown.stop @click="emit('select',region.id)"><span>{{region.id}}{{region.uncertain?' ?':''}}</span></button><div v-if="crop" class="vision-crop" :style="style(crop)" aria-hidden="true"/></div>
    <p class="form-help">定位框为模型建议，可能有偏差；可点击区域或开启框选。下方坐标也可用键盘编辑。</p><div class="vision-coordinates"><label v-for="key in (['x','y','w','h'] as const)" :key="key">{{names[key]}}<input type="number" :aria-label="`框选${names[key]}坐标`" :min="key==='x'||key==='y'?0:1" max="1000" step="1" :value="Math.round(crop?.[key]??({x:0,y:0,w:1000,h:1000}[key]))" :disabled="disabled" @input="coordinate(key,$event)"/></label></div><small class="form-help">相对坐标 0–1000；局部识别只发送框内画面。</small>
    <AppModal :open="zoom" :title="`查看 ${image.id} 原图`" wide @close="zoom=false"><img class="vision-zoom-image" :src="image.dataUrl" :alt="image.name"/></AppModal>
  </div>
</template>
