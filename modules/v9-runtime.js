import { createLifecycleScope } from "./shared/lifecycle.js";
import { mountV9DrawingTools } from "./drawing-tools/v9-drawing-tools.js";
import { createPageLifecycle } from "./shared/page-lifecycle-v9.js";
import { INSTRUMENTS, GATE_CONTRACTS, createSessionQueue } from "./shared/universe-v9.js";
import { createV9KlineView } from "../kline/v9-kline-view.js?v=v9-local-kline-20261130-1";
import { createGateKlineController } from "../kline/gate-kline-controller.js?v=v9-local-kline-20261130-1";
import { createKlineRotationPause } from "./kline-rotation-pause.js?v=v9-local-kline-20261123-1";

const lifecycle=createLifecycleScope();
try{localStorage.removeItem("vegas-v9-signal-lifecycle-v1")}catch(_){}
let pageLifecycle=null;
const isRuntimeHidden=()=>pageLifecycle?pageLifecycle.isSuspended():document.hidden;
const app=document.getElementById("app"),rollingFrame=document.getElementById("rolling-cards-frame");
const logoFrame=document.getElementById("logo-frame"),timeframeFrame=document.getElementById("timeframe-frame");
const klineHost=document.getElementById("kline-host"),RANDOM_START="vegas-v9-last-random-start";
const TIMEFRAME_STORAGE="vegas-v9-selected-timeframe",VALID_TIMEFRAMES=new Set(["1H","2H","4H","8H","D"]);
function loadTimeframe(){try{const saved=localStorage.getItem(TIMEFRAME_STORAGE);if(VALID_TIMEFRAMES.has(saved))return saved;}catch(_){}return "4H";}
let timeframe=loadTimeframe();
let destroyed=false,logoIndex=0,interactionResumeTimer=null,userRotationPaused=false;
let firstCarouselSettle=true,carouselInitialized=false,transitionLogoIndex=null,controller=null,drawingTools=null;
let quoteBusy=false,foregroundInterval=null,quoteAbort=null;
const interactionLocks=new Set();
let sessionQueue=[...createSessionQueue()],previous="";
try{previous=localStorage.getItem(RANDOM_START)||"";if(!previous){const legacy=localStorage.getItem("vegas-v6-last-random-start")||"";if(INSTRUMENTS.some(item=>item.symbol===legacy)){previous=legacy;localStorage.setItem(RANDOM_START,legacy)}}}catch(_){}
const firstIndex=sessionQueue.findIndex(item=>item.symbol!==previous);
if(firstIndex>0)sessionQueue=[...sessionQueue.slice(firstIndex),...sessionQueue.slice(0,firstIndex)];
else if(firstIndex<0&&sessionQueue.length>1)sessionQueue.push(sessionQueue.shift());
try{localStorage.setItem(RANDOM_START,sessionQueue[0].symbol)}catch(_){}
if(INSTRUMENTS.length!==22||Object.keys(GATE_CONTRACTS).length!==INSTRUMENTS.length)throw new Error("V9 instrument universe mismatch");
const GATE_INSTRUMENTS=INSTRUMENTS.map(item=>Object.freeze({...item,gateContract:GATE_CONTRACTS[item.symbol]}));
if(GATE_INSTRUMENTS.some(item=>!item.gateContract))throw new Error("V9 Gate contract mapping incomplete");
function sendLogoSymbol(index=logoIndex){const item=sessionQueue[index];if(item&&logoFrame?.contentWindow)logoFrame.contentWindow.postMessage({type:"VEGAS_LOGO_SET_SYMBOL",symbol:item.symbol},location.origin);}
function sendLogoTimeframe(value=timeframe){if(logoFrame?.contentWindow)logoFrame.contentWindow.postMessage({type:"VEGAS_LOGO_SET_TIMEFRAME",timeframe:value},location.origin);}
function sendLogoState(index=logoIndex,value=timeframe){sendLogoSymbol(index);sendLogoTimeframe(value);}
function setInteractionLock(source,active){
 if(destroyed)return;
 if(active){
  interactionLocks.add(source);
  if(interactionResumeTimer!==null){clearTimeout(interactionResumeTimer);interactionResumeTimer=null;}
  if(source!=="kline-pointer"&&source!=="kline-wheel")view?.setAutoPaused?.(true);
  return;
 }
 interactionLocks.delete(source);
 if(interactionLocks.size||interactionResumeTimer!==null)return;
 interactionResumeTimer=setTimeout(()=>{
  interactionResumeTimer=null;
  if(!destroyed&&!isRuntimeHidden()&&!interactionLocks.size&&!userRotationPaused)view?.setAutoPaused?.(false);
 },0);
}
function onCarouselTransition(index){
 if(destroyed||!sessionQueue.length)return;
 const normalized=((index%sessionQueue.length)+sessionQueue.length)%sessionQueue.length;
 transitionLogoIndex=normalized===logoIndex?null:normalized;
 sendLogoSymbol(normalized);
}
function onCarouselSettle(index){
 if(destroyed||!sessionQueue.length)return;
 const normalized=((index%sessionQueue.length)+sessionQueue.length)%sessionQueue.length,item=sessionQueue[normalized];
 if(!item)return;
 logoIndex=normalized;transitionLogoIndex=null;
 sendLogoState(normalized,timeframe);
 drawingTools?.setSymbol(item.symbol);
 if(controller){
  const patrol=firstCarouselSettle;
  firstCarouselSettle=false;
  if(controller.state.symbol!==item.symbol||controller.state.timeframe!==timeframe||patrol){
   void controller.select(item.symbol,GATE_CONTRACTS[item.symbol],timeframe,patrol);
  }
 }
}
const view=createV9KlineView({host:klineHost,onInteractionChange:setInteractionLock,onTransition:onCarouselTransition,onSettle:onCarouselSettle});
drawingTools=mountV9DrawingTools({app,onModeChange:active=>setInteractionLock("drawing-tools",active)});
let drawingLayoutRefresh=null,drawingLayoutRefreshSecond=null;
function refreshDrawingLayout(){
 if(destroyed)return;
 drawingLayoutRefresh?.();
 drawingLayoutRefreshSecond?.();
 // iOS rotation can report the new orientation before viewport geometry settles.
 // Wait two animation frames so the shared layout and hit regions use final dimensions.
 drawingLayoutRefresh=lifecycle.animationFrame(()=>{
  drawingLayoutRefresh=null;
  drawingLayoutRefreshSecond=lifecycle.animationFrame(()=>{
   drawingLayoutRefreshSecond=null;
   drawingTools.refreshLayout();
  });
 });
}
lifecycle.listen(window,"resize",refreshDrawingLayout,{passive:true});
lifecycle.listen(window,"orientationchange",refreshDrawingLayout,{passive:true});
if(window.screen?.orientation)lifecycle.listen(window.screen.orientation,"change",refreshDrawingLayout,{passive:true});
if(window.visualViewport)lifecycle.listen(window.visualViewport,"resize",refreshDrawingLayout,{passive:true});
function setUserRotationPaused(paused){
 if(userRotationPaused===paused)return;
 userRotationPaused=paused;
 if(paused){
  if(interactionResumeTimer!==null){clearTimeout(interactionResumeTimer);interactionResumeTimer=null;}
  view.setAutoPaused(true);
  return;
 }
 if(!destroyed&&!isRuntimeHidden()&&!interactionLocks.size)view.setAutoPaused(false);
}
const rotationPause=createKlineRotationPause({target:klineHost,onToggle:()=>setUserRotationPaused(!userRotationPaused)});
controller=createGateKlineController({frame:{contentWindow:view},instruments:GATE_INSTRUMENTS,isHidden:isRuntimeHidden,onState:s=>{if(s.status==="gap-patrol-started"||s.status==="gap-patrol-completed")console.info("[VEGAS V9 K-line patrol]",s);if(s.status==="request-failed"||s.status==="cache-unavailable"||s.status==="cache-write-failed"||s.status==="carousel-cache-read-failed")console.warn("[VEGAS V9 data]",s);}});
lifecycle.listen(window,"unhandledrejection",event=>console.error("[VEGAS V9 unhandled rejection]",event.reason));
lifecycle.listen(window,"error",event=>console.error("[VEGAS V9 runtime error]",event.message,event.filename,event.lineno));
function selectSymbol(symbol,patrolOnOpen=false){
 const index=sessionQueue.findIndex(item=>item.symbol===symbol);
 if(index<0)return false;
 if(patrolOnOpen)firstCarouselSettle=true;
 view.goTo(index);
 if(view.ready()&&view.index()===index)onCarouselSettle(index);
 return true;
}
function transitionToIndex(index){
 if(destroyed||isRuntimeHidden()||!sessionQueue.length)return;
 const normalized=((index%sessionQueue.length)+sessionQueue.length)%sessionQueue.length;
 view.goTo(normalized);
}
async function transitionToTimeframe(value){
 if(!VALID_TIMEFRAMES.has(value)||destroyed||isRuntimeHidden()||value===timeframe)return;
 timeframe=value;
 try{localStorage.setItem(TIMEFRAME_STORAGE,timeframe)}catch(_){}
 sendLogoTimeframe(timeframe);
 const requestedTimeframe=timeframe,cached=await controller.loadCarouselCharts(requestedTimeframe);
 if(destroyed||isRuntimeHidden()||timeframe!==requestedTimeframe)return;
 const bySymbol=new Map(cached.map(entry=>[entry.symbol,entry]));
 view.setCarouselCharts(sessionQueue.map(entry=>bySymbol.get(entry.symbol)||{symbol:entry.symbol,candles:[],ema:null}),requestedTimeframe);
 carouselInitialized=true;
 onCarouselSettle(view.index());
}
function syncTimeframeWheel(){
 if(timeframeFrame?.contentWindow)timeframeFrame.contentWindow.postMessage({type:"VEGAS_TIMEFRAME_SET",timeframe},location.origin);
}
function startSymbolRotation(){
 if(destroyed||isRuntimeHidden())return;
 sendLogoState(transitionLogoIndex??logoIndex,timeframe);syncTimeframeWheel();
 if(!interactionLocks.size&&!userRotationPaused){view.setAutoPaused(false);view.resumeCarousel();}
}
function stopSymbolRotation(){view.pauseCarousel();}
async function initializeCarousel(){
 const requestedTimeframe=timeframe,cached=await controller.loadCarouselCharts(requestedTimeframe);
 if(destroyed||isRuntimeHidden()||timeframe!==requestedTimeframe)return;
 const bySymbol=new Map(cached.map(entry=>[entry.symbol,entry]));
 view.setCarouselCharts(sessionQueue.map(entry=>bySymbol.get(entry.symbol)||{symbol:entry.symbol,candles:[],ema:null}),requestedTimeframe);
 carouselInitialized=true;
}
async function refreshCardQuotes(){
 if(destroyed||isRuntimeHidden()||quoteBusy||typeof window.updateQuotes!=="function")return;
 quoteBusy=true;const abort=new AbortController();quoteAbort=abort;
 try{
  let rows=null,lastError=null;
  for(let attempt=0;attempt<3;attempt++){
   try{const response=await fetch("https://api.gateio.ws/api/v4/futures/usdt/tickers",{cache:"no-store",headers:{Accept:"application/json"},signal:abort.signal});if(!response.ok)throw new Error("Gate futures tickers HTTP "+response.status);const body=await response.json();if(!Array.isArray(body))throw new Error("Gate futures tickers response invalid");rows=body;break;}
   catch(error){lastError=error;if(abort.signal.aborted||destroyed||isRuntimeHidden()||attempt===2)throw error;await new Promise(resolve=>setTimeout(resolve,700*Math.pow(2,attempt)));}
  }
  if(!rows)throw lastError||new Error("Gate futures tickers unavailable");
  if(destroyed||isRuntimeHidden())return;
  const byContract=new Map(rows.map(row=>[String(row.contract||""),row])),updates=[];
  for(const item of INSTRUMENTS){
   const row=byContract.get(GATE_CONTRACTS[item.symbol]);if(!row)continue;
   const last=Number(row.last);if(!Number.isFinite(last)||last<=0)continue;
   const change=Number(row.change_price);let open=Number.isFinite(change)?last-change:NaN;
   if(!(open>0)){const pct=Number(row.change_percentage);if(Number.isFinite(pct)&&pct>-100)open=last/(1+pct/100);}
   if(open>0&&Number.isFinite(open))updates.push([item.index,last,open]);
  }
  if(!destroyed&&!isRuntimeHidden())window.updateQuotes(updates);
 }catch(error){if(error.name!=="AbortError"&&!isRuntimeHidden()&&!destroyed)console.warn("[VEGAS V9 Gate card quotes]",error);}
 finally{if(quoteAbort===abort)quoteAbort=null;quoteBusy=false;}
}
function startForegroundTimers(){if(destroyed||isRuntimeHidden())return;if(!foregroundInterval)foregroundInterval=lifecycle.interval(()=>{refreshCardQuotes();void controller.refresh();},300000);}
function stopForegroundTimers(){foregroundInterval?.();foregroundInterval=null;quoteAbort?.abort();quoteAbort=null;}
function suspendRuntime(){if(destroyed)return;interactionLocks.clear();if(interactionResumeTimer!==null){clearTimeout(interactionResumeTimer);interactionResumeTimer=null;}document.documentElement.classList.add("vegas-page-hidden");stopForegroundTimers();stopSymbolRotation();controller.suspend();}
function resumeRuntime(){if(destroyed||isRuntimeHidden())return;document.documentElement.classList.remove("vegas-page-hidden");controller.resume();if(!carouselInitialized)void initializeCarousel();refreshDrawingLayout();startForegroundTimers();startSymbolRotation();refreshCardQuotes();}
function teardown(){if(destroyed)return;destroyed=true;drawingTools.destroy();if(interactionResumeTimer!==null)clearTimeout(interactionResumeTimer);interactionLocks.clear();pageLifecycle?.destroy();stopForegroundTimers();stopSymbolRotation();controller.destroy();rotationPause.destroy();view.destroy();lifecycle.destroy();}
pageLifecycle=createPageLifecycle({documentRef:document,windowRef:window,onSuspend:suspendRuntime,onResume:resumeRuntime,onPageHideFinal:teardown});
document.documentElement.classList.toggle("vegas-page-hidden",isRuntimeHidden());
lifecycle.listen(window,"beforeunload",teardown,{once:true});
lifecycle.listen(logoFrame,"load",()=>{if(!isRuntimeHidden())sendLogoState(transitionLogoIndex??logoIndex,timeframe);});
lifecycle.listen(timeframeFrame,"load",syncTimeframeWheel);
lifecycle.listen(window,"message",event=>{
 if(event.origin!==location.origin)return;
 if(event.source===timeframeFrame?.contentWindow){
  if(event.data?.type==="VEGAS_TIMEFRAME_CHANGE"&&typeof event.data.timeframe==="string"){transitionToTimeframe(event.data.timeframe);return;}
  if(event.data?.type==="VEGAS_TIMEFRAME_INTERACTION"&&typeof event.data.active==="boolean"){setInteractionLock("timeframe-wheel",event.data.active);return;}
  return;
 }
 if(event.source!==window)return;
 if(event.data?.type==="VEGAS_CARD_INTERACTION"&&typeof event.data.active==="boolean"){setInteractionLock("rolling-cards",event.data.active);return;}
 if(event.data?.type==="VEGAS_CARD_SELECT"&&typeof event.data.symbol==="string"){const i=sessionQueue.findIndex(x=>x.symbol===event.data.symbol);if(i>=0)transitionToIndex(i);}
});
function initializeCards(){
 if(typeof window.setCardOrder!=="function")return false;
 const ready=window.setCardOrder(sessionQueue.map(x=>x.symbol));
 if(ready){rollingFrame?.classList.add("is-ready");refreshCardQuotes();}
 return ready;
}
if(!initializeCards()&&document.readyState!=="complete")lifecycle.listen(window,"load",initializeCards,{once:true});
syncTimeframeWheel();startSymbolRotation();void controller.select(sessionQueue[logoIndex].symbol,GATE_CONTRACTS[sessionQueue[logoIndex].symbol],timeframe,true);firstCarouselSettle=false;void initializeCarousel();refreshCardQuotes();startForegroundTimers();
window.V9Kline=Object.freeze({select:selectSymbol,refresh:()=>controller.refresh(),get state(){return controller.state;}});
console.info("[VEGAS V9] mounted",INSTRUMENTS.length,"Gate K-line + local cards");
