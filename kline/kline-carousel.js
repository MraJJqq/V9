/* KlineCarousel: original V9 carousel motion engine; data is supplied externally. */
(function(root){
function KlineCarousel(opt){
  opt=opt||{};
  var cv=opt.canvas,ctx=cv.getContext('2d');
  var AUTO=opt.autoMs||10000,MAXC=opt.maxCandles||120;
  var UP=opt.upColor||'#26a69a',DN=opt.downColor||'#ef5350';
  var LOG=opt.log!==false;
  var TOP=opt.top==null?0.14:opt.top,BOT=opt.bottom==null?0.86:opt.bottom;
  var SIDE=opt.side==null?0.05:opt.side,DIM=opt.dwellDim==null?0.4:opt.dwellDim;
  var onSettle=opt.onSettle,onDrawOverlay=opt.onDrawOverlay,onTransition=opt.onTransition,onGetRange=opt.onGetRange;
  var W=0,H=0,dpr=Math.min(window.devicePixelRatio||1,2),charts=[],N=0;
  function prep(arr){
    var d=[],lo=Infinity,hi=-Infinity;
    for(var i=0;i<(arr||[]).length;i++){
      var k=arr[i],r;
      if(Array.isArray(k))r=[+k[0],+k[1],+k[2],+k[3]];
      else r=[+(k.o!=null?k.o:k.open),+(k.h!=null?k.h:k.high),+(k.l!=null?k.l:k.low),+(k.c!=null?k.c:k.close)];
      if(r.some(isNaN))continue;d.push(r);
    }
    d=d.slice(-MAXC);
    for(var j=0;j<d.length;j++){if(d[j][2]<lo)lo=d[j][2];if(d[j][1]>hi)hi=d[j][1]}
    return {d:d,lo:lo,hi:hi,log:LOG&&lo>0};
  }
  var pos=0,vel=0,target=0,dragging=false,settled=false,soft=false;
  var settleT=0,lastTouch=0,lastNow=0,lastDraw=0,lastSid=0,raf=0,dimA=[],paused=false,autoPaused=false,destroyed=false;
  function expandRange(c,id){if(typeof onGetRange!=='function')return;var r=onGetRange(id);if(!r||!Number.isFinite(r.min)||!Number.isFinite(r.max))return;c.lo=Math.min(c.lo,r.min);c.hi=Math.max(c.hi,r.max);c.log=c.lo>0}
  function resetState(){N=charts.length;dimA=[];for(var i=0;i<N;i++)dimA.push(1);settled=false;lastDraw=0}
  function resize(){W=cv.clientWidth;H=cv.clientHeight;cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);lastDraw=0}
  function sidOf(j){return N?((j%N)+N)%N:0}
  function alphaOf(d){return Math.pow(Math.max(0,1-Math.abs(d)*1.7),2.4)}
  function snapTo(t,s){target=t;dragging=false;soft=!!s;if(onTransition)onTransition(sidOf(target))}
  function drawChart(c,a,dy,sc,id){
    var n=c.d.length;if(a<0.004||!n)return;
    var px=W*(1-2*SIDE)/n,off=W*SIDE,top=H*TOP,bot=H*BOT;
    var f=c.log?Math.log:function(v){return v},ll=f(c.lo),span=(f(c.hi)-ll)||1;
    function Y(v){return bot-(f(v)-ll)/span*(bot-top)}
    ctx.save();ctx.translate(W/2,H/2+dy);ctx.scale(sc,sc);ctx.translate(-W/2,-H/2);
    ctx.globalAlpha=a;ctx.lineWidth=Math.max(1,Math.min(2,px*0.12));
    var bw=Math.max(1.5,px*0.58);
    for(var i=0;i<n;i++){
      var k=c.d[i],x=off+i*px+px/2,up=k[3]>=k[0],col=up?UP:DN;
      ctx.strokeStyle=col;ctx.fillStyle=col;
      ctx.beginPath();ctx.moveTo(x,Y(k[1]));ctx.lineTo(x,Y(k[2]));ctx.stroke();
      var y1=Y(Math.max(k[0],k[3])),y2=Y(Math.min(k[0],k[3])),bh=Math.max(1,y2-y1);
      if(!up)ctx.fillRect(x-bw/2,y1,bw,bh);
      ctx.strokeRect(x-bw/2,y1,bw,bh);
    }
    if(typeof onDrawOverlay==='function')onDrawOverlay(ctx,c.d,{W:W,H:H,top:top,bot:bot,off:off,px:px,lo:c.lo,hi:c.hi,log:c.log},id);
    ctx.restore();
  }
  function start(){if(destroyed)return;paused=false;cancelAnimationFrame(raf);lastNow=0;lastDraw=0;raf=requestAnimationFrame(frame)}
  function frame(now){
    if(paused||destroyed)return;
    raf=requestAnimationFrame(frame);
    var dt=Math.min(0.033,(now-(lastNow||now))/1000);lastNow=now;var near=false;
    if(N<2){pos=0;vel=0;target=0;near=true}
    else if(!dragging){
      var K=soft?24:170,Cd=2*Math.sqrt(K)*(soft?1.15:1.05);
      vel+=(K*(target-pos)-Cd*vel)*dt;pos+=vel*dt;
      near=Math.abs(target-pos)<0.0005&&Math.abs(vel)<0.005;
      if(near){pos=target;vel=0}
    }
    if(near&&!settled){settled=true;settleT=now;lastSid=sidOf(target);if(onSettle&&N)onSettle(lastSid)}
    if(!near)settled=false;
    if(N>1&&settled&&now-settleT>=AUTO&&now-lastTouch>3000&&!autoPaused)snapTo(target+1,true);
    if(settled&&now-lastDraw<100)return;
    var gd=Math.min(0.1,(now-lastDraw)/1000);lastDraw=now;ctx.clearRect(0,0,W,H);if(!N)return;
    var sid=sidOf(target),dw=settled&&!autoPaused?Math.max(0,Math.min(1,(now-settleT)/AUTO)):0;
    for(var i=0;i<N;i++){var want=1;if(N>1&&settled&&i===sid)want=1-DIM*dw;else if(!settled&&i===lastSid)want=dimA[i];dimA[i]+=(want-dimA[i])*Math.min(1,gd*8)}
    if(N<2){drawChart(charts[0],1,0,1,0);return}
    var b=Math.round(pos);for(var j=b-1;j<=b+1;j++){var d=j-pos,id=sidOf(j);drawChart(charts[id],alphaOf(d)*dimA[id],d*H*0.16,1-0.1*Math.min(1,Math.abs(d)),id)}
  }
  function onVis(){if(document.hidden){cancelAnimationFrame(raf);resetGesture()}else if(!paused){if(settled)settleT=performance.now();start()}}
  var ps=new Map(),ly=0,lx=0,lt=0,drag=false,axis="";
  function down(e){if(N<2)return;if(ps.size){axis="multi";drag=false;dragging=false;return}cv.setPointerCapture(e.pointerId);ps.set(e.pointerId,1);ly=e.clientY;lx=e.clientX;lt=e.timeStamp;vel=0;dragging=false;drag=false;axis="";lastTouch=performance.now()}
  function move(e){if(!ps.has(e.pointerId))return;var dx=e.clientX-lx,dy=e.clientY-ly;if(!axis){if(Math.max(Math.abs(dx),Math.abs(dy))<7)return;axis=Math.abs(dy)>Math.abs(dx)?"vertical":"horizontal";if(axis==="vertical"){dragging=true;drag=true}}if(axis!=="vertical")return;var dts=Math.max(0.001,(e.timeStamp-lt)/1000);ly=e.clientY;lx=e.clientX;lt=e.timeStamp;lastTouch=performance.now();var dp=-dy/(H*0.4);pos+=dp;vel=vel*0.6+(dp/dts)*0.4}
  function up(e){if(!ps.has(e.pointerId))return;ps.delete(e.pointerId);lastTouch=performance.now();if(axis!=="vertical"){drag=false;dragging=false;return}drag=false;var v=Math.max(-4,Math.min(4,vel));snapTo(Math.round(pos+v*0.12));axis=""}
  function resetGesture(){
    var ids=Array.from(ps.keys());ps.clear();drag=false;dragging=false;axis="";vel=0;lastTouch=performance.now();
    if(wt){clearTimeout(wt);wt=0}wOn=false;
    if(N>1){pos=target;settled=false}
    for(var i=0;i<ids.length;i++){try{if(cv.hasPointerCapture&&cv.hasPointerCapture(ids[i]))cv.releasePointerCapture(ids[i])}catch(_){}}
  }
  var wt=0,wStart=0,wOn=false;
  function wheel(e){if(Math.abs(e.deltaY)<=Math.abs(e.deltaX))return;e.preventDefault();if(N<2)return;lastTouch=performance.now();if(!wOn){wOn=true;wStart=pos}dragging=true;vel=0;pos+=e.deltaY/(H*0.64);clearTimeout(wt);wt=setTimeout(function(){var m=pos-wStart,t=Math.round(pos);if(t===Math.round(wStart)&&Math.abs(m)>0.02)t+=m>0?1:-1;wOn=false;snapTo(t)},120)}
  cv.addEventListener('pointerdown',down);cv.addEventListener('pointermove',move);cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);cv.addEventListener('lostpointercapture',up);cv.addEventListener('wheel',wheel,{passive:false});document.addEventListener('visibilitychange',onVis);window.addEventListener('orientationchange',resetGesture);window.addEventListener('resize',resetGesture);
  var ro=null;if(window.ResizeObserver){ro=new ResizeObserver(resize);ro.observe(cv)}else window.addEventListener('resize',resize);
  resize();start();
  return {
    setCharts:function(list){charts=(list||[]).map(prep);for(var i=0;i<charts.length;i++)expandRange(charts[i],i);resetState()},
    setChart:function(i,candles){charts[i]=prep(candles);expandRange(charts[i],i);if(charts.length!==N)resetState();else lastDraw=0},
    next:function(){if(N>1)snapTo(Math.round(target)+1,true)},
    prev:function(){if(N>1)snapTo(Math.round(target)-1,true)},
    goTo:function(i){if(N<2)return;var cur=sidOf(target),dlt=((i-cur)%N+N)%N;if(dlt>N/2)dlt-=N;snapTo(target+dlt,true)},
    index:function(){return sidOf(target)},
    pause:function(){if(paused||destroyed)return;paused=true;cancelAnimationFrame(raf);raf=0},
    resume:function(){if(!destroyed&&!document.hidden){if(settled)settleT=performance.now();lastTouch=performance.now();start()}},
    setAutoPaused:function(value){var next=!!value;if(autoPaused===next)return;autoPaused=next;lastTouch=performance.now();if(!autoPaused&&settled)settleT=lastTouch},
    destroy:function(){destroyed=true;cancelAnimationFrame(raf);clearTimeout(wt);cv.removeEventListener('pointerdown',down);cv.removeEventListener('pointermove',move);cv.removeEventListener('pointerup',up);cv.removeEventListener('pointercancel',up);cv.removeEventListener('lostpointercapture',up);cv.removeEventListener('wheel',wheel);document.removeEventListener('visibilitychange',onVis);window.removeEventListener('orientationchange',resetGesture);window.removeEventListener('resize',resetGesture);if(ro)ro.disconnect();else window.removeEventListener('resize',resize)}
  };
}
root.KlineCarousel=KlineCarousel;
})(window);
export const KlineCarousel=window.KlineCarousel;
