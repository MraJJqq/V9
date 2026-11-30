import { KlineCarousel } from "./kline-carousel.js?v=v9-local-kline-20261130-1";
import { EMA_DEFS, calculateEmaFrom } from "./v9-vegas-ema.js?v=v9-local-kline-20261123-1";

export function createV9KlineView({host,onInteractionChange=()=>{},onTransition=()=>{},onSettle=()=>{}}){
 if(!host)throw new TypeError("K-line host element is required");
 const canvas=document.createElement("canvas");
 canvas.setAttribute("aria-label","K线品种轮播");
 canvas.style.cssText="position:absolute;inset:0;width:100%;height:100%;display:block;z-index:0;background:transparent;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none";
 host.appendChild(canvas);
 const symbols=[],symbolIndex=new Map(),candlesByIndex=[],emaByIndex=[],emaSourceRowsByIndex=[],fullEmaByIndex=[];
 let activeCalculatedIndex=-1;
 let activeSymbol="",activeTimeframe="",destroyed=false,wheelTimer=null,pendingIndex=null;
 const activeSources=new Set(),activePointers=new Set(),pendingCandlesBySymbol=new Map(),pendingEmaBySymbol=new Map();
 function interaction(source,active){
  const was=activeSources.has(source);
  if(active)activeSources.add(source);else activeSources.delete(source);
  if(was!==active)onInteractionChange(source,active);
 }
 function normalizeEma(values,rows){
  const result=new Map();
  for(const def of EMA_DEFS){
   const raw=values?.[String(def.period)]??values?.[def.period],out=new Float64Array(Math.min(120,rows.length));out.fill(NaN);
   const start=raw&&raw.length>=rows.length?Math.max(0,raw.length-out.length):0;
   for(let i=0;i<out.length;i++){const value=raw?.[start+i];if(Number.isFinite(value)&&value>0)out[i]=value}
   result.set(def.period,out);
  }
  return result;
 }
 function setEmaAt(index,rows,values=null,calculateMissing=false){
  if(index<0||index>=symbols.length)return;
  if(values){
   emaByIndex[index]=normalizeEma(values,rows);
   const full=new Map();let hasFull=false;
   for(const def of EMA_DEFS){
    const raw=values[String(def.period)]??values[def.period];
    if(raw&&raw.length===rows.length){
     const out=new Float64Array(raw.length);
     for(let i=0;i<raw.length;i++)out[i]=Number.isFinite(raw[i])&&raw[i]>0?raw[i]:NaN;
     full.set(def.period,out);hasFull=true;
    }
   }
   if(hasFull){
    if(activeCalculatedIndex>=0&&activeCalculatedIndex!==index){fullEmaByIndex[activeCalculatedIndex]=null;emaSourceRowsByIndex[activeCalculatedIndex]=null}
    fullEmaByIndex[index]=full;emaSourceRowsByIndex[index]=rows.slice();activeCalculatedIndex=index;
   }else if(activeCalculatedIndex===index){fullEmaByIndex[index]=null;emaSourceRowsByIndex[index]=null;activeCalculatedIndex=-1}
   return;
  }
  if(!calculateMissing){emaByIndex[index]=normalizeEma(null,rows);return}
  if(activeCalculatedIndex!==index){
   if(activeCalculatedIndex>=0){fullEmaByIndex[activeCalculatedIndex]=null;emaSourceRowsByIndex[activeCalculatedIndex]=null}
   activeCalculatedIndex=index;
  }
  const previousRows=emaSourceRowsByIndex[index]||[];
  let prefix=0;
  while(prefix<Math.min(previousRows.length,rows.length)&&previousRows[prefix].t===rows[prefix].t&&previousRows[prefix].c===rows[prefix].c)prefix++;
  const previous=fullEmaByIndex[index],full=new Map();
  for(const def of EMA_DEFS)full.set(def.period,calculateEmaFrom(rows,def.period,previous?.get(def.period)||null,prefix));
  emaSourceRowsByIndex[index]=rows.slice();fullEmaByIndex[index]=full;
  const tail=new Map();
  for(const def of EMA_DEFS){const source=full.get(def.period),out=new Float64Array(Math.min(120,rows.length)),start=Math.max(0,source.length-out.length);for(let i=0;i<out.length;i++)out[i]=source[start+i];tail.set(def.period,out)}
  emaByIndex[index]=tail;
 }
 function drawOverlay(ctx,rows,g,id){
  const values=emaByIndex[id];if(!values||!rows.length||!Number.isFinite(g.lo)||!Number.isFinite(g.hi))return;
  const f=g.log?Math.log:function(v){return v},ll=f(g.lo),span=(f(g.hi)-ll)||1;
  const y=v=>g.bot-(f(v)-ll)/span*(g.bot-g.top);
  for(const def of EMA_DEFS){
   const line=values.get(def.period);if(!line)continue;
   const offset=Math.max(0,line.length-rows.length);ctx.beginPath();let started=false;
   for(let i=0;i<rows.length;i++){
    const value=line[offset+i];if(!Number.isFinite(value)||value<=0){started=false;continue}
    const x=g.off+i*g.px+g.px/2,py=y(value);
    if(!Number.isFinite(py)){started=false;continue}
    if(!started){ctx.moveTo(x,py);started=true}else ctx.lineTo(x,py);
   }
   if(started){ctx.strokeStyle=def.color;ctx.lineWidth=def.width;ctx.lineJoin="round";ctx.lineCap="round";ctx.stroke()}
  }
 }
 function getRange(id){
  const values=emaByIndex[id];if(!values)return null;
  let min=Infinity,max=-Infinity;
  for(const def of EMA_DEFS){const line=values.get(def.period);if(!line)continue;const start=Math.max(0,line.length-120);for(let i=start;i<line.length;i++){const v=line[i];if(Number.isFinite(v)&&v>0){min=Math.min(min,v);max=Math.max(max,v)}}}
  return min===Infinity?null:{min,max};
 }
 const engine=new KlineCarousel({
  canvas,autoMs:10000,maxCandles:120,log:true,
  upColor:"#26a69a",downColor:"#ef5350",
  onTransition:index=>{if(!destroyed)onTransition(index)},
  onSettle:index=>{if(!destroyed)onSettle(index)},
  onDrawOverlay:drawOverlay,
  onGetRange:getRange
 });
 function seriesKey(symbol,timeframe){return String(timeframe||"")+"|"+String(symbol||"")}
 function setCarouselCharts(list,timeframe="4H"){
  activeTimeframe=String(timeframe||"4H");
  for(const key of pendingCandlesBySymbol.keys())if(!key.startsWith(activeTimeframe+"|"))pendingCandlesBySymbol.delete(key);
  for(const key of pendingEmaBySymbol.keys())if(!key.startsWith(activeTimeframe+"|"))pendingEmaBySymbol.delete(key);
  const rows=Array.isArray(list)?list:[];
  symbols.length=0;symbolIndex.clear();candlesByIndex.length=0;emaByIndex.length=0;emaSourceRowsByIndex.length=0;fullEmaByIndex.length=0;activeCalculatedIndex=-1;
  for(let i=0;i<rows.length;i++){
   const item=rows[i]||{},symbol=String(item.symbol||"");
   symbols.push(symbol);if(symbol)symbolIndex.set(symbol,i);
   const full=Array.isArray(item.candles)?item.candles:[],candles=full.slice(-120);
   candlesByIndex[i]=candles;
   setEmaAt(i,full,item.ema||null);
  }
  engine.setCharts(candlesByIndex);
  for(const [key,full] of pendingCandlesBySymbol){
   if(!key.startsWith(activeTimeframe+"|"))continue;
   const symbol=key.slice(activeTimeframe.length+1),index=symbolIndex.get(symbol);if(index==null)continue;
   const next=full.slice(-120);activeSymbol=symbol;candlesByIndex[index]=next;setEmaAt(index,full);engine.setChart(index,next);pendingCandlesBySymbol.delete(key);
  }
  for(const [key,pending] of pendingEmaBySymbol){
   if(!key.startsWith(activeTimeframe+"|"))continue;
   const symbol=key.slice(activeTimeframe.length+1);
   if(symbolIndex.has(symbol)){activeSymbol=symbol;setVegasEmaCandles(pending.rows,pending.values,activeTimeframe);pendingEmaBySymbol.delete(key)}
  }
  if(pendingIndex!==null){const index=pendingIndex;pendingIndex=null;engine.goTo(index)}
 }
 function setCandles(rows,symbol=activeSymbol,timeframe=activeTimeframe){
  if(!symbol)return;
  const full=Array.isArray(rows)?rows:[],index=symbolIndex.get(symbol),key=seriesKey(symbol,timeframe);
  activeSymbol=symbol;
  if(index==null||String(timeframe)!==activeTimeframe){pendingCandlesBySymbol.set(key,full);return}
  const next=full.slice(-120);
  candlesByIndex[index]=next;setEmaAt(index,full);
  engine.setChart(index,next);
 }
 function setVegasEmaCandles(rows,values=null,timeframe=activeTimeframe){
  const index=symbolIndex.get(activeSymbol),incoming=Array.isArray(rows)?rows:[],key=seriesKey(activeSymbol,timeframe);
  if(index==null||String(timeframe)!==activeTimeframe){pendingEmaBySymbol.set(key,{rows:incoming,values});return}
  const source=incoming.length?incoming:candlesByIndex[index]||[];
  if(values)setEmaAt(index,source,values);
  else setEmaAt(index,source,null,true);
  engine.setChart(index,candlesByIndex[index]||[]);
 }
 function setVegasEmaValues(values){setVegasEmaCandles(candlesByIndex[symbolIndex.get(activeSymbol)]||[],values,activeTimeframe)}
 function setHistoryStatus(symbol,count,complete,state,error,timeframe="4H"){
  const status=state||(complete?(count>=676?"ready":"exchange-history-exhausted"):"incomplete");
  host.dataset.emaHistoryStatus=status;host.dataset.emaHistorySymbol=symbol;host.dataset.emaHistoryCount=String(count);
  host.dataset.emaAvailablePeriods=[12,36,43,144,169,576,676].filter(period=>count>=period).join(",");
  if(status==="exchange-history-exhausted")console.warn("[VEGAS V9] "+symbol+" exchange history exhausted at "+count+" "+timeframe+" candles; available EMA periods: "+host.dataset.emaAvailablePeriods);
  if(status==="request-failed")console.warn("[VEGAS V9] "+symbol+" history request failed; retained "+count+" cached/latest "+timeframe+" candles.",error||"");
 }
 function migrateLegacyViewportKey(key){host.dataset.klineSeriesKey=String(key||"")}
 function pauseCarousel(){engine.pause()}
 function resumeCarousel(){engine.resume()}
 function setAutoPaused(value){engine.setAutoPaused(value)}
 function goTo(index){if(symbols.length<2){pendingIndex=index;return}engine.goTo(index)}
 function index(){return engine.index()}
 function ready(){return symbols.length>1}
 canvas.addEventListener("pointerdown",event=>{activePointers.add(event.pointerId);interaction("kline-pointer",true)});
 for(const type of ["pointerup","pointercancel","lostpointercapture"])canvas.addEventListener(type,event=>{activePointers.delete(event.pointerId);if(!activePointers.size)interaction("kline-pointer",false)});
 canvas.addEventListener("wheel",()=>{
  interaction("kline-wheel",true);if(wheelTimer!==null)clearTimeout(wheelTimer);
  wheelTimer=setTimeout(()=>{wheelTimer=null;interaction("kline-wheel",false)},250);
 },{passive:true});
 function releasePointers(){activePointers.clear();interaction("kline-pointer",false)}
 function onVisibilityChange(){if(document.hidden)releasePointers()}
 window.addEventListener("orientationchange",releasePointers);
 window.addEventListener("resize",releasePointers);
 window.addEventListener("blur",releasePointers);
 document.addEventListener("visibilitychange",onVisibilityChange);
 host.classList.add("is-ready");
 function destroy(){
  if(destroyed)return;destroyed=true;if(wheelTimer!==null)clearTimeout(wheelTimer);
  for(const source of activeSources)onInteractionChange(source,false);
  activeSources.clear();activePointers.clear();pendingCandlesBySymbol.clear();pendingEmaBySymbol.clear();window.removeEventListener("orientationchange",releasePointers);window.removeEventListener("resize",releasePointers);window.removeEventListener("blur",releasePointers);document.removeEventListener("visibilitychange",onVisibilityChange);engine.destroy();canvas.remove();symbols.length=0;symbolIndex.clear();candlesByIndex.length=0;emaByIndex.length=0;
 }
 return Object.freeze({setCandles,setVegasEmaCandles,setVegasEmaValues,setHistoryStatus,migrateLegacyViewportKey,setCarouselCharts,pauseCarousel,resumeCarousel,setAutoPaused,goTo,index,ready,destroy});
}
