import test from "node:test";
import assert from "node:assert/strict";
import { createKlineMaintenanceCoordinator } from "../kline/maintenance-coordinator.js";
import { candleSourceWins, calculateEmaRows } from "../kline/gate-kline-controller.js";

function deferred(){
  let resolve;
  const promise=new Promise(r=>{resolve=r});
  return {promise,resolve};
}

test("maintenance coordinator uses backfill as the sole integrity entry",async()=>{
  let backfillCalls=0,refreshAllCalls=0;
  const controller={refreshAll(){refreshAllCalls++},suspend(){},resume(){},destroy(){}};
  const backfill={requestFullScan(){backfillCalls++;return Promise.resolve({completed:true})},suspend(){},resume(){},destroy(){}};
  const coordinator=createKlineMaintenanceCoordinator({controller,backfill,auditIntervalMs:60000});
  await coordinator.run("open");
  await coordinator.run("scheduled");
  assert.equal(backfillCalls,1);
  assert.equal(refreshAllCalls,0);
  coordinator.destroy();
});

test("integrity mismatch forces a backfill scan",async()=>{
  const reasons=[];
  const controller={suspend(){},resume(){},destroy(){}};
  const backfill={requestFullScan(reason){reasons.push(reason);return Promise.resolve()},suspend(){},resume(){},destroy(){}};
  const coordinator=createKlineMaintenanceCoordinator({controller,backfill,auditIntervalMs:60000});
  await coordinator.run("open");
  await coordinator.run("integrity-mismatch");
  assert.deepEqual(reasons,["open","integrity-mismatch"]);
  coordinator.destroy();
});

test("daily audit timer triggers the independent backfill system",async()=>{
  let calls=0;
  const controller={suspend(){},resume(){},destroy(){}};
  const backfill={requestFullScan(){calls++;return Promise.resolve()},suspend(){},resume(){},destroy(){}};
  const coordinator=createKlineMaintenanceCoordinator({controller,backfill,auditIntervalMs:1000});
  await coordinator.run("open");
  await new Promise(resolve=>setTimeout(resolve,1100));
  assert.equal(calls,2);
  coordinator.destroy();
});

test("foreground resume restores backfill scheduling without forcing an early full scan",async()=>{
  const calls=[];
  const controller={suspend(){},resume(){calls.push("controller-resume");return Promise.resolve()},destroy(){}};
  const backfill={requestFullScan(){calls.push("scan");return Promise.resolve()},suspend(){},resume(scan=true){calls.push(scan?"resume-scan":"resume-only");return Promise.resolve()},destroy(){}};
  const coordinator=createKlineMaintenanceCoordinator({controller,backfill,auditIntervalMs:60000});
  await coordinator.run("open");
  coordinator.suspend();
  await coordinator.resume();
  assert.deepEqual(calls,["scan","controller-resume","resume-only"]);
  coordinator.destroy();
});

test("REST candles win conflicts against newer WebSocket timestamps",()=>{
  const staleRest={t:100,o:10,h:12,l:9,c:11,v:100,_restRequestedAt:1000};
  const websocket={t:100,o:10,h:13,l:9,c:12,v:120,_wsReceivedAt:5000};
  const freshRest={t:100,o:10,h:14,l:9,c:13,v:130,_restRequestedAt:6000};
  assert.equal(candleSourceWins(staleRest,websocket),false);
  assert.equal(candleSourceWins(websocket,staleRest),true);
  assert.equal(candleSourceWins(freshRest,websocket),true);
  assert.equal(candleSourceWins(websocket,freshRest),false);
});

test("newer REST responses win over older REST responses",()=>{
  const oldRest={t:100,o:10,h:12,l:9,c:11,v:100,_restRequestedAt:1000};
  const newRest={t:100,o:10,h:13,l:9,c:12,v:120,_restRequestedAt:2000};
  assert.equal(candleSourceWins(newRest,oldRest),true);
  assert.equal(candleSourceWins(oldRest,newRest),false);
});

test("EMA ignores the unfinished candle close and carries the last confirmed value",()=>{
  const step=3600;
  const now=15*step*1000+30*60*1000;
  const candles=Array.from({length:15},(_,index)=>({
    t:(index+1)*step,
    o:100+index,
    h:102+index,
    l:99+index,
    c:101+index,
    v:10
  }));
  const changedOpen=[...candles];
  changedOpen[14]={...changedOpen[14],c:999,h:1000};
  const first=calculateEmaRows(candles,"1H",now);
  const second=calculateEmaRows(changedOpen,"1H",now);
  for(const period of [12,36,43,144,169,576,676]){
    const a=first.get(period),b=second.get(period);
    assert.equal(a.length,candles.length);
    assert.equal(a[14],a[13]);
    assert.equal(b[14],b[13]);
    assert.equal(a[14],b[14]);
  }
});

test("suspend clears a queued follow-up so resume does not replay stale work",async()=>{
  const gate=deferred();
  let refreshCalls=0;
  const controller={refreshAll(){refreshCalls++;return gate.promise},suspend(){},resume(){},destroy(){}};
  const backfill={requestFullScan(){return Promise.resolve()},suspend(){},resume(){},destroy(){}};
  const coordinator=createKlineMaintenanceCoordinator({controller,backfill});
  const first=coordinator.run("open");
  coordinator.run("scheduled");
  coordinator.suspend();
  assert.equal(coordinator.state.pendingRun,false);
  gate.resolve();
  await first;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(refreshCalls,1);
  coordinator.destroy();
});
