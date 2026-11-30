import "./kline-carousel.js";
import { EMA_DEFS } from "./ema-engine.js?v=v9-local-kline-20261123-1";
export function mountV9KlineCarousel({host,onSettle=()=>{}}={}){
 if(!host)throw new TypeError("K-line carousel host is required");
 const canvas=document.createElement("canvas");
 canvas.setAttribute("aria-label","K线品种轮播");
 canvas.style.cssText="position:absolute;inset:0;width:100%;height:100%;display:block;z-index:3;background:transparent;pointer-events:none";
 host.appendChild(canvas);
 const legacy=[...host.querySelectorAll("canvas")].filter(node=>node!==canvas);
 for(const node of legacy)node.style.opacity="0";
 let records=[],destroyed=false,legacyVisible=false;

 const engine=new window.KlineCarousel({canvas,autoMs:10000,maxCandles:120,onSettle:index=>{if(!destroyed)onSettle(index)},onTransition:()=>setLegacyView(false),onGetRange:id=>{
  const values=records[id]?.emaValues;if(!values)return null;let min=Infinity,max=-Infinity;
  for(const def of EMA_DEFS){const line=values[String(def.period)]??values[def.period];if(!Array.isArray(line))continue;for(let i=Math.max(0,line.length-120);i<line.length;i++){const value=line[i];if(Number.isFinite(value)&&value>0){min=Math.min(min,value);max=Math.max(max,value)}}}
  return min===Infinity?null:{min,max};
 },onDrawOverlay:(ctx,bars,g,id)=>{
  const record=records[id];if(!record?.emaValues)return;
  const f=g.log?Math.log:((v)=>v),ll=f(g.lo),span=(f(g.hi)-ll)||1;
  const y=v=>g.bot-(f(v)-ll)/span*(g.bot-g.top);
  for(const def of EMA_DEFS){
   const values=record.emaValues[String(def.period)]??record.emaValues[def.period];if(!Array.isArray(values))continue;
   const offset=values.length-bars.length;
   ctx.beginPath();let started=false;
   for(let i=0;i<bars.length;i++){
    const value=values[offset+i];if(!Number.isFinite(value)||value<=0){started=false;continue}
    const x=g.off+i*g.px+g.px/2,yy=y(value);
    if(!started){ctx.moveTo(x,yy);started=true}else ctx.lineTo(x,yy);
   }
   if(started){ctx.strokeStyle=def.color;ctx.lineWidth=def.width;ctx.lineJoin="round";ctx.lineCap="round";ctx.stroke()}
  }
 }});
 let pointers=new Map(),axis=null,startPoint=null;
 function down(e){if(e.target!==host&&!host.contains(e.target))return;if(pointers.size>=2){pointers.clear();axis=null;return}pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===1){startPoint={x:e.clientX,y:e.clientY};axis=null}}
 function move(e){const p=pointers.get(e.pointerId);if(!p||!startPoint)return;const dx=e.clientX-startPoint.x,dy=e.clientY-startPoint.y;if(!axis&&Math.max(Math.abs(dx),Math.abs(dy))>8)axis=Math.abs(dy)>Math.abs(dx)*1.15?"y":"x"}
 function up(e){if(!pointers.has(e.pointerId))return;pointers.delete(e.pointerId);if(pointers.size)return;if(axis==="y"&&startPoint){const dy=e.clientY-startPoint.y;if(Math.abs(dy)>28){if(dy<0)engine.next();else engine.prev()}}axis=null;startPoint=null}
 function cancel(e){pointers.delete(e.pointerId);if(!pointers.size){axis=null;startPoint=null}}
 host.addEventListener("pointerdown",down,true);host.addEventListener("pointermove",move,true);host.addEventListener("pointerup",up,true);host.addEventListener("pointercancel",cancel,true);
 function wheel(e){
  if(e.ctrlKey||Math.abs(e.deltaX)>Math.abs(e.deltaY)||!e.deltaY)return;
  e.preventDefault();e.stopImmediatePropagation();setLegacyView(false);
  const Wheel=host.ownerDocument.defaultView.WheelEvent;
  canvas.dispatchEvent(new Wheel("wheel",{deltaX:e.deltaX,deltaY:e.deltaY,deltaZ:e.deltaZ,deltaMode:e.deltaMode,ctrlKey:e.ctrlKey,shiftKey:e.shiftKey,altKey:e.altKey,metaKey:e.metaKey,cancelable:true}));
 }
 host.addEventListener("wheel",wheel,{capture:true,passive:false});
 function setLegacyView(active){legacyVisible=!!active;for(const node of legacy)node.style.opacity=legacyVisible?"1":"0";canvas.style.opacity=legacyVisible?"0":"1"}
 function setCharts(list){records=Array.isArray(list)?list:[];engine.setCharts(records.map(item=>item?.candles||[]))}
 function updateSeries(item){const i=records.findIndex(x=>x.symbol===item.symbol);if(i<0)return false;records[i]=item;engine.setChart(i,item.candles||[]);return true}
 function goTo(i){engine.goTo(i)}
 function pause(){engine.pause()}
 function resume(){engine.resume()}
 function index(){return engine.index()}
 function destroy(){if(destroyed)return;destroyed=true;host.removeEventListener("pointerdown",down,true);host.removeEventListener("pointermove",move,true);host.removeEventListener("pointerup",up,true);host.removeEventListener("pointercancel",cancel,true);host.removeEventListener("wheel",wheel,true);engine.destroy();canvas.remove();for(const node of legacy)node.style.opacity=""}
 return Object.freeze({setCharts,updateSeries,goTo,pause,resume,index,setLegacyView,destroy,get charts(){return records.length}})
}
