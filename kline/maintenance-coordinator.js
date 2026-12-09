export function createKlineMaintenanceCoordinator({controller,backfill,isHidden=()=>false,auditIntervalMs=24*60*60*1000}={}) {
  if (!controller || !backfill) throw new TypeError("K-line maintenance requires both engines");
  const BACKFILL_AUDIT_INTERVAL=Math.max(1000,Number(auditIntervalMs)||24*60*60*1000);
  let destroyed=false,suspended=false,cyclePromise=null,resumePromise=null,pendingRun=false,pendingReason="scheduled",lifecycleEpoch=0,lastBackfillRunAt=0,auditTimer=null;

  const canRun=()=>!destroyed&&!suspended&&!isHidden();
  const settle=work=>Promise.resolve().then(work).then(
    value=>({status:"fulfilled",value}),
    reason=>({status:"rejected",reason})
  );

  function clearAuditTimer(){if(auditTimer!==null){clearTimeout(auditTimer);auditTimer=null;}}
  function scheduleAudit(){
    clearAuditTimer();
    if(!canRun())return;
    const dueAt=lastBackfillRunAt?lastBackfillRunAt+BACKFILL_AUDIT_INTERVAL:Date.now();
    auditTimer=setTimeout(()=>{auditTimer=null;if(canRun())void run("daily-audit");},Math.max(1000,dueAt-Date.now()));
  }

  async function executeCycle(reason,resuming=false,epoch=lifecycleEpoch) {
    if(resuming) await controller.resume();
    if(!canRun()||epoch!==lifecycleEpoch)return {skipped:true,reason:"not-active"};
    // Realtime updates and connection recovery belong to the WebSocket controller.
    // This coordinator has one K-line integrity entry: the independent backfill engine.
    const backfillDue=reason==="integrity-mismatch"||reason==="daily-audit"||!lastBackfillRunAt||Date.now()-lastBackfillRunAt>=BACKFILL_AUDIT_INTERVAL;
    let backfillResult;
    if(backfillDue){
      lastBackfillRunAt=Date.now();
      backfillResult=await settle(()=>resuming?backfill.resume(true):backfill.requestFullScan(reason));
    }else{
      backfillResult=resuming?await settle(()=>backfill.resume(false)):{status:"fulfilled",value:{skipped:true,reason:"24-hour-audit-not-due"}};
    }
    scheduleAudit();
    return {
      skipped:false,
      backfill:backfillResult,
      failed:backfillResult.status==="rejected"?1:0
    };
  }

  function startCycle(reason,resuming=false) {
    const current=executeCycle(reason,resuming,lifecycleEpoch).finally(()=>{
      if(cyclePromise===current)cyclePromise=null;
      if(pendingRun&&!resumePromise&&canRun()){
        const nextReason=pendingReason;
        pendingRun=false;
        pendingReason="scheduled";
        queueMicrotask(()=>{if(canRun()&&!cyclePromise)void startCycle(nextReason,false)});
      }
    });
    cyclePromise=current;
    return current;
  }

  function run(reason="scheduled") {
    if(!canRun())return Promise.resolve({skipped:true,reason:"not-active"});
    if(cyclePromise){
      pendingRun=true;
      if(reason==="integrity-mismatch"||pendingReason!=="integrity-mismatch")pendingReason=reason;
      return cyclePromise;
    }
    return startCycle(reason,false);
  }

  function suspend(){
    if(destroyed||suspended)return;
    suspended=true;
    clearAuditTimer();
    lifecycleEpoch++;
    pendingRun=false;
    pendingReason="scheduled";
    controller.suspend();
    backfill.suspend();
  }

  function resume(){
    if(destroyed||isHidden())return Promise.resolve(false);
    if(resumePromise)return resumePromise;
    clearAuditTimer();
    suspended=false;
    const current=(async()=>{
      // Wait for any pre-suspend backfill cycle to settle before starting the single
      // resume cycle. This prevents overlapping full-history maintenance runs.
      while(cyclePromise){
        const active=cyclePromise;
        try{await active}catch(_){}
      }
      if(!canRun())return false;
      pendingRun=false;
      pendingReason="scheduled";
      await startCycle("resume",true);
      return true;
    })().finally(()=>{
      if(resumePromise===current)resumePromise=null;
      if(pendingRun&&canRun()&&!cyclePromise){
        const nextReason=pendingReason;
        pendingRun=false;
        pendingReason="scheduled";
        queueMicrotask(()=>{if(canRun()&&!cyclePromise)void startCycle(nextReason,false)});
      }
    });
    resumePromise=current;
    return current;
  }

  function destroy(){
    if(destroyed)return;
    destroyed=true;
    suspended=true;
    clearAuditTimer();
    pendingRun=false;
    controller.destroy();
    backfill.destroy();
  }

  return Object.freeze({
    run,suspend,resume,destroy,
    get state(){return Object.freeze({destroyed,suspended,running:!!cyclePromise,pendingRun,pendingReason})}
  });
}
