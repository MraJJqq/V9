export function createKlineMaintenanceCoordinator({controller,backfill,isHidden=()=>false}={}) {
  if (!controller || !backfill) throw new TypeError("K-line maintenance requires both engines");
  let destroyed=false,suspended=false,cyclePromise=null,integrityRerun=false;

  const canRun=()=>!destroyed&&!suspended&&!isHidden();

  function run(reason="scheduled") {
    if(!canRun())return Promise.resolve({skipped:true,reason:"not-active"});
    if(cyclePromise){
      if(reason==="integrity-mismatch")integrityRerun=true;
      return cyclePromise;
    }
    const current=Promise.allSettled([
      controller.refreshAll(),
      backfill.requestFullScan(reason)
    ]).then(results=>({
      skipped:false,
      update:results[0],
      backfill:results[1],
      failed:results.filter(item=>item.status==="rejected").length
    })).finally(()=>{
      if(cyclePromise===current)cyclePromise=null;
      if(integrityRerun&&canRun()){
        integrityRerun=false;
        queueMicrotask(()=>{if(canRun())void run("integrity-mismatch")});
      }
    });
    cyclePromise=current;
    return current;
  }

  function suspend(){
    if(destroyed||suspended)return;
    suspended=true;
    controller.suspend();
    backfill.suspend();
  }

  async function resume(){
    if(destroyed||isHidden())return false;
    suspended=false;
    await controller.resume();
    if(!canRun())return false;
    await Promise.allSettled([controller.refreshAll(),backfill.resume()]);
    return true;
  }

  function destroy(){
    if(destroyed)return;
    destroyed=true;
    suspended=true;
    integrityRerun=false;
    controller.destroy();
    backfill.destroy();
  }

  return Object.freeze({
    run,suspend,resume,destroy,
    get state(){return Object.freeze({destroyed,suspended,running:!!cyclePromise,integrityRerun})}
  });
}
