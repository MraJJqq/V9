import test from "node:test";
import assert from "node:assert/strict";
import { createKlineMaintenanceCoordinator } from "../kline/maintenance-coordinator.js";

function deferred(){
  let resolve;
  const promise=new Promise(r=>{resolve=r});
  return {promise,resolve};
}

test("maintenance coordinator queues a scheduled cycle received during an active cycle",async()=>{
  const gate=deferred();
  let refreshCalls=0,backfillCalls=0;
  const controller={refreshAll(){refreshCalls++;return refreshCalls===1?gate.promise:Promise.resolve({updated:1})},suspend(){},resume(){},destroy(){}};
  const backfill={requestFullScan(){backfillCalls++;return Promise.resolve({completed:true})},suspend(){},resume(){},destroy(){}};
  const coordinator=createKlineMaintenanceCoordinator({controller,backfill});
  const first=coordinator.run("open");
  const overlapping=coordinator.run("scheduled");
  assert.equal(overlapping,first);
  assert.equal(coordinator.state.pendingRun,true);
  gate.resolve({updated:1});
  await first;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(refreshCalls,2);
  assert.equal(backfillCalls,2);
  assert.equal(coordinator.state.pendingRun,false);
  coordinator.destroy();
});

test("integrity-mismatch reason is not downgraded by a later scheduled trigger",async()=>{
  const gate=deferred();
  const reasons=[];
  const controller={refreshAll(){return gate.promise},suspend(){},resume(){},destroy(){}};
  const backfill={requestFullScan(reason){reasons.push(reason);return Promise.resolve()},suspend(){},resume(){},destroy(){}};
  const coordinator=createKlineMaintenanceCoordinator({controller,backfill});
  const first=coordinator.run("open");
  coordinator.run("integrity-mismatch");
  coordinator.run("scheduled");
  gate.resolve();
  await first;
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(reasons,["open","integrity-mismatch"]);
  coordinator.destroy();
});

test("destroy prevents a queued maintenance rerun",async()=>{
  const gate=deferred();
  let refreshCalls=0;
  const controller={refreshAll(){refreshCalls++;return gate.promise},suspend(){},resume(){},destroy(){}};
  const backfill={requestFullScan(){return Promise.resolve()},suspend(){},resume(){},destroy(){}};
  const coordinator=createKlineMaintenanceCoordinator({controller,backfill});
  const first=coordinator.run("open");
  coordinator.run("scheduled");
  coordinator.destroy();
  gate.resolve();
  await first;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(refreshCalls,1);
});
