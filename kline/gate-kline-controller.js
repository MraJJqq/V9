   // EMA cache is read in parallel with the K-line cache; verification or repair never
   // blocks the first paint or the live subscription path.
   void restoreEmaRepairTasks().catch(error=>onState({status:"ema-repair-task-recovery-failed",error:String(error?.message||error)}));
   if(cachedRows.length){
    void (async()=>{
     try{
      const displayRows=normalize(cachedRows,tf);
      let cachedEma=displayDB?await readEmaSeries(key,displayRows,displayDB):null;
      if(!cachedEma)cachedEma=await loadOrRebuildEmaSeries(key,displayRows,cached,displayDB);
      if(!current(token)||!canWork()||loadedKey!==key||!sameEmaSourceRows(candles,displayRows,tf)||!cachedEma)return;
      onState({status:"ema-cache-display-ready",key,candleCount:displayRows.length,source:"indexeddb"});
      render(candles,token,tf,cachedEma,false,false);
     }catch(error){onState({symbol,contract:c,timeframe:tf,status:"ema-load-deferred",error:String(error?.message||error)})}
    })();
   }


   // 2H and UTC+8 daily live candles share the same 1H subscription source.
   if(tf==="2H"||tf==="D"){
    void (async()=>{
     try{
      const oneKey=keyOf(c,"1H"),hourlyLatest=await latest(c,tf==="D"?48:8,"1H");
      if(!current(token)||!canWork())return;
      await write(oneKey,hourlyLatest,false,tf==="D"?"daily-live-seed":"two-hour-live-seed");
      const oneSnapshot=await read(oneKey),hourlyRows=merge(oneSnapshot.candles);
      if(tf==="2H")twoHourHourly=hourlyRows.slice(-12);else dailyHourly=hourlyRows.slice(-48);
      const emaResult=await updateEmaCache(oneKey,oneSnapshot.candles);
      if(emaResult.status==="failed")throw new Error("1H EMA cache failed during derived timeframe live seed");
      if(loadedKey===key&&candles.length)render(candles,token,tf);
     }catch(error){onState({symbol,contract:c,timeframe:tf,status:tf==="D"?"daily-live-seed-failed":"2h-live-seed-failed",error:String(error?.message||error)})}
    })();
   }
   // Latest-tail refresh and historical patrol run after the cache has already painted.
   try{await updateLatest(c,tf,token,true,cached)}catch(error){onState({symbol,contract:c,timeframe:tf,status:"latest-refresh-failed",error:String(error?.message||error)})}
   if(!current(token)||!canWork())return false;
   startHistoryQueue(forceLatest);
   return loadedKey===key&&candles.length>0;
  }catch(e){
   if(current(token))onState({symbol,contract,timeframe,count:candles.length,historyComplete:complete,status:"cache-read-failed",error:String(e?.message||e)});
   return false;
  }
 }
 async function refresh(){if(stopped||!contract||!canWork())return false;const key=keyOf(contract,timeframe);if(backfillJobs.has(key)||(queueRunning&&!completed.has(key)))return true;return updateLatest(contract,timeframe,selection,true)}
 async function createLocalInventory(){
  const plan=buildPatrolPlan(instruments,symbol,timeframe),inventory=new Map();
  for(let offset=0;offset<plan.length;offset+=8){
   if(!canWork())throw new Error("Local K-line inventory interrupted");
   const batch=plan.slice(offset,offset+8),snapshots=await Promise.all(batch.map(task=>read(task.key)));
   for(let i=0;i<batch.length;i++)inventory.set(batch[i].key,snapshots[i]);
  }
  onState({status:"local-cache-inventory-ready",total:plan.length,readSeries:inventory.size,deviceLocal:true});
  return inventory;
 }
 let allSeriesRefreshPromise=null,refreshAllRequested=false,latestPatrolOffset=0;
 async function refreshAll(inventory=null,options={}){
  if(stopped||!canWork())return {total:0,updated:0,failed:0,skipped:true};
  if(allSeriesRefreshPromise){refreshAllRequested=true;return allSeriesRefreshPromise;}
  const basePlan=buildPatrolPlan(instruments,symbol,timeframe),offset=basePlan.length?latestPatrolOffset%basePlan.length:0;
  const plan=basePlan.slice(offset).concat(basePlan.slice(0,offset));
  const job=(async()=>{
   let cursor=0,processed=0,updated=0,failed=0;const finishedIndexes=new Set();
   onState({status:"latest-patrol-started",total:plan.length,concurrency:2});
   const worker=async()=>{
    while(cursor<plan.length&&canWork()&&!stopped){
     const taskIndex=cursor++,task=plan[taskIndex];
     let ok=false;
     try{
      ok=options.force!==true&&Date.now()-(latestCheckedAt.get(task.key)||0)<60000?true:await updateLatest(task.contract,task.timeframe,null,true,inventory?.get(task.key)||null);
     }catch(error){ok=false;onState({status:"latest-patrol-series-failed",symbol:task.symbol,contract:task.contract,timeframe:task.timeframe,error:String(error?.message||error)})}
     if(ok)updated++;else failed++;
     if(canWork()){processed++;finishedIndexes.add(taskIndex)}
     onState({status:"latest-patrol-progress",symbol:task.symbol,timeframe:task.timeframe,completed:processed,total:plan.length,updated,failed});
    }
   };
   await Promise.all(Array.from({length:Math.min(2,plan.length)},worker));
   let completedPrefix=0;while(finishedIndexes.has(completedPrefix))completedPrefix++;
   latestPatrolOffset=(offset+completedPrefix)%Math.max(1,basePlan.length);
   const result={total:plan.length,updated,failed,interrupted:completedPrefix<plan.length||!canWork()};
   onState({status:"latest-patrol-finished",...result});
   return result;
  })().finally(()=>{if(allSeriesRefreshPromise===job)allSeriesRefreshPromise=null;if(refreshAllRequested&&canWork()&&!stopped){refreshAllRequested=false;queueMicrotask(()=>{if(canWork()&&!stopped)void refreshAll()})}});
  allSeriesRefreshPromise=job;
  return job;
 }
 function suspend(){paused=true;refreshAllRequested=false;if(emaRepairTimer){clearTimeout(emaRepairTimer);emaRepairTimer=0;emaRepairTimerDue=0}if(historyRoundTimer){clearTimeout(historyRoundTimer);historyRoundTimer=0}if(historyRetryTimer){clearTimeout(historyRetryTimer);historyRetryTimer=0}if(cacheRetryTimer){clearTimeout(cacheRetryTimer);cacheRetryTimer=0}for(const controller of requestControllers)controller.abort("page-hidden");void flushPendingWrites()}
 function resume(){
  if(stopped||isHidden())return false;
  paused=false;forceLatestSweep=true;
  void restoreEmaRepairTasks().then(()=>scheduleEmaRepair(0)).catch(error=>onState({status:"ema-repair-task-recovery-failed",error:String(error?.message||error)}));
  if(contract){
   const resumeSymbol=symbol,resumeContract=contract,resumeTimeframe=timeframe;
   const pending=latestJobs.get(keyOf(resumeContract,resumeTimeframe));
   if(pending)return pending.finally(()=>canWork()&&contract===resumeContract&&timeframe===resumeTimeframe?select(resumeSymbol,resumeContract,resumeTimeframe,true):false);
   return select(resumeSymbol,resumeContract,resumeTimeframe,true);
  }
  return startHistoryQueue(true);
 }
 function destroy(){if(stopped)return;stopped=true;paused=true;if(emaRepairTimer){clearTimeout(emaRepairTimer);emaRepairTimer=0;emaRepairTimerDue=0}if(historyRoundTimer){clearTimeout(historyRoundTimer);historyRoundTimer=0}if(historyRetryTimer){clearTimeout(historyRetryTimer);historyRetryTimer=0}if(cacheRetryTimer){clearTimeout(cacheRetryTimer);cacheRetryTimer=0}selection++;for(const controller of requestControllers)controller.abort("controller-destroyed");void flushPendingWrites()}

 async function exportDiagnostics(){
  const db=await getDB();
  if(!db)throw new Error("IndexedDB unavailable; local cache diagnostics cannot be read");
  const plan=buildPatrolPlan(instruments,symbol,timeframe),series=[];
  const hourlyByContract=new Map(),hourlyCompleteByContract=new Map();
  for(const task of plan){
   const result=await new Promise((resolve,reject)=>{
    let tx;
    try{tx=db.transaction([STORE,META_STORE,EMA_STORE,LEGACY_STORE],"readonly")}catch(error){reject(error);return}
    const rowsReq=tx.objectStore(STORE).index("series").getAll(task.key);
    const metaReq=tx.objectStore(META_STORE).get(task.key);
    const emaReq=tx.objectStore(EMA_STORE).index("series").getAll(task.key);
    const emaMetaReq=tx.objectStore(META_STORE).get("ema|"+task.key);
    const legacyReq=tx.objectStore(LEGACY_STORE).get(task.key);
    const values={rows:null,meta:null,emaRows:null,emaMeta:null,legacy:null};
    let ready=0,settled=false;
    const done=(name,request)=>{request.onsuccess=()=>{values[name]=request.result??null;if(++ready===5&&!settled){settled=true;resolve(values)}};request.onerror=()=>{if(!settled){settled=true;reject(request.error||tx.error||new Error("Diagnostic IndexedDB read failed"))}}};
    done("rows",rowsReq);done("meta",metaReq);done("emaRows",emaReq);done("emaMeta",emaMetaReq);done("legacy",legacyReq);
    tx.onerror=tx.onabort=()=>{if(!settled){settled=true;reject(tx.error||new Error("Diagnostic IndexedDB transaction failed"))}};
   });
   const raw=result.rows||[],legacyRows=normalize(result.legacy?.candles||[],task.timeframe);
   const rawValid=raw.filter(row=>isValidCandle(row,task.timeframe));
   const rows=merge(normalize(raw.map(({id,series,...row})=>row),task.timeframe),legacyRows);
   const volatileRows=normalize(memoryCache.get(task.key)?.candles||[],task.timeframe);
   const indexedByTime=new Map(rawValid.map(row=>[row.t,row]));
   const volatileConflicts=volatileRows.filter(row=>{const indexed=indexedByTime.get(row.t);return indexed&&(indexed.o!==row.o||indexed.h!==row.h||indexed.l!==row.l||indexed.c!==row.c||indexed.v!==row.v)});
   const volatileConflictsAgainstGateVerified=volatileConflicts.filter(row=>Number(indexedByTime.get(row.t)?._gateHistoryVerifiedAt)>0);
   const volatileConflictsThatWouldWin=volatileConflicts.filter(row=>candleSourceWins(row,indexedByTime.get(row.t)));
   const uniqueTimes=new Set(rawValid.map(row=>row.t));
   const gaps=findCandleGaps(rows,task.timeframe);
   const meta=result.meta||null,emaMeta=result.emaMeta||null,emaRows=result.emaRows||[];
   const emaByTime=new Map(emaRows.map(row=>[row.t,row]));
   const emaErrors={};
   for(const period of EMA_PERIODS){
    let invalid=0;
    for(let i=0;i<rows.length;i++){
     const candle=rows[i],record=emaByTime.get(candle.t),value=record?.["e"+period],closedIndex=isClosedCandle(candle,task.timeframe)?i:i-1,shouldExist=closedIndex>=period-1;
     if(!record||record.id!==task.key+"|"+candle.t||record.series!==task.key||record.t!==candle.t||
        (isClosedCandle(candle,task.timeframe)&&record.sourceClose!==candle.c)||record.valueSignature!==emaRecordSignature(record)||
        (shouldExist?!(Number.isFinite(value)&&value>0):value!==null))invalid++;
    }
    emaErrors[String(period)]=invalid;
   }
   const emaSignatureMatches=!!emaMeta&&emaMeta.version===EMA_VERSION&&emaMeta.valid===true&&
    isEmaCacheMetadataCompatible(emaMeta,rows,task.timeframe);
   // Detect every independent recalculation mismatch, not only invalid/missing latest values.
   const recalculatedEma=calculateEmaRows(rows,task.timeframe);
   for(const period of EMA_PERIODS){const expected=recalculatedEma.get(period);for(let i=0;i<rows.length;i++){const actual=emaByTime.get(rows[i].t)?.["e"+period],target=expected?.[i],closedIndex=isClosedCandle(rows[i],task.timeframe)?i:i-1;if(!Number.isFinite(target)?actual!==null:(!Number.isFinite(actual)||Math.abs(actual-target)>Math.max(1e-10,Math.abs(target)*1e-10)))emaErrors[String(period)]++}}
   const emaVerified=emaSignatureMatches&&emaRows.length===rows.length&&Object.values(emaErrors).every(count=>count===0);
   const metaCountMatches=!!meta&&meta.candleCount===rows.length;
   const metaBoundsMatch=!!meta&&meta.oldestTimestamp===(rows[0]?.t??null)&&meta.newestTimestamp===(rows.at(-1)?.t??null);
   const latestExpected=expectedLatestCandleTimestamp(task.timeframe);
   const latestLagPeriods=rows.length?Math.max(0,Math.floor((latestExpected-rows.at(-1).t)/(MS[task.timeframe]/1000))):null;
   const auditRows=rows.filter(row=>row.t<=(latestExpected??-Infinity));
   const gateHistoryVerifiedRows=auditRows.filter(row=>Number(row._gateHistoryVerifiedAt)>0).length;
   const gateHistoryUnverifiedRows=Math.max(0,auditRows.length-gateHistoryVerifiedRows);
   const localHistoryFingerprint=fingerprintCandleRows(auditRows);
   const sourceAuditCountMatches=Number(meta?.fullHistoryGateVerifiedCount)===auditRows.length&&auditRows.length>0;
   const sourceAuditFingerprintMatches=!!meta?.fullHistoryGateFingerprint&&meta.fullHistoryGateFingerprint===localHistoryFingerprint;
   const gateHistoryAuditVerified=meta?.fullHistoryGateAuditVersion===2&&Number.isFinite(meta?.fullHistoryGateVerifiedAt)&&sourceAuditCountMatches&&sourceAuditFingerprintMatches&&gateHistoryUnverifiedRows===0;
   const sourceProvenanceSamples=rawValid.slice(-10).map(row=>({t:row.t,restRequestedAt:row._restRequestedAt??null,wsReceivedAt:row._wsReceivedAt??null,gateHistoryVerifiedAt:row._gateHistoryVerifiedAt??null}));
   const volatileConflictSamples=volatileConflicts.slice(0,10).map(row=>{const indexed=indexedByTime.get(row.t);return {t:row.t,indexedOHLCV:[indexed.o,indexed.h,indexed.l,indexed.c,indexed.v],volatileOHLCV:[row.o,row.h,row.l,row.c,row.v],indexedGateHistoryVerifiedAt:indexed._gateHistoryVerifiedAt??null,volatileRestRequestedAt:row._restRequestedAt??null,volatileWsReceivedAt:row._wsReceivedAt??null,volatileWouldWin:candleSourceWins(row,indexed)}});
   const historyVerified=isHistorySnapshotVerified(meta,rows,task.timeframe);
   const entry={
    symbol:task.symbol,contract:task.contract,timeframe:task.timeframe,key:task.key,
    rawIndexedRows:raw.length,legacyRows:legacyRows.length,validRows:rows.length,
    invalidIndexedRows:raw.length-rawValid.length,duplicateIndexedTimestamps:Math.max(0,rawValid.length-uniqueTimes.size),
    oldestTimestamp:rows[0]?.t??null,newestTimestamp:rows.at(-1)?.t??null,
    internalGapCount:gaps.length,missingCandleCount:gaps.reduce((sum,gap)=>sum+gap.missingCount,0),
    gapSamples:gaps.slice(0,20),latestExpectedTimestamp:latestExpected,latestLagPeriods,
    latestCoverage:hasLatestCoverage(rows,task.timeframe),volumeMissingRows:raw.filter(row=>!Number.isFinite(Number(row.v))).length+(result.legacy?.candles||[]).filter(row=>!Number.isFinite(Number(row.v))).length,
    historyBoundaryReached:meta?.historyBoundaryReached===true,historyComplete:meta?.historyComplete===true,
    fullHistoryGateAuditVersion:meta?.fullHistoryGateAuditVersion??null,fullHistoryGateVerifiedAt:meta?.fullHistoryGateVerifiedAt??null,fullHistoryGateVerifiedCount:meta?.fullHistoryGateVerifiedCount??null,
    fullHistoryGateFingerprint:meta?.fullHistoryGateFingerprint??null,localHistoryFingerprint,
    sourceAuditCountMatches,sourceAuditFingerprintMatches,gateHistoryAuditVerified,
    gateHistoryVerifiedRows,gateHistoryUnverifiedRows,
    rowsWithRestRequestTimestamp:rawValid.filter(row=>Number(row._restRequestedAt)>0).length,
    rowsWithWebSocketTimestamp:rawValid.filter(row=>Number(row._wsReceivedAt)>0).length,
    rowsWithoutRequestTimestamp:rawValid.filter(row=>!(Number(row._restRequestedAt)>0)&&!(Number(row._wsReceivedAt)>0)).length,
    sourceProvenanceSamples,
    volatileCacheRows:volatileRows.length,volatileOhlcvConflicts:volatileConflicts.length,
    volatileConflictsAgainstGateVerified:volatileConflictsAgainstGateVerified.length,
    volatileConflictsThatWouldWin:volatileConflictsThatWouldWin.length,volatileConflictSamples,
    latestGapStatus:meta?.latestGapStatus??"missing-meta",requestStatus:meta?.requestStatus??"missing-meta",
    lastError:meta?.lastError??null,cachedCandleCount:meta?.candleCount??null,
    metaCountMatches,metaBoundsMatch,historyVerified,
    emaIndexedRows:emaRows.length,emaMetaCount:emaMeta?.candleCount??null,
    emaSignatureMatches,emaInvalidRowsByPeriod:emaErrors,emaVerified,
    fullyVerified:historyVerified&&metaCountMatches&&metaBoundsMatch&&emaVerified,
    cacheMode:meta?.cacheMode??"missing"
   };
   series.push(entry);
   if(task.timeframe==="1H"){
    hourlyByContract.set(task.contract,rows);
    hourlyCompleteByContract.set(task.contract,isHistorySnapshotVerified(meta,rows,"1H")&&isHistoryCacheConsistent(meta,rows,"1H")&&gaps.length===0);
   }
  }
  const byKey=new Map(series.map(item=>[item.key,item]));
  for(const task of plan.filter(item=>item.timeframe==="2H")){
   const actual=byKey.get(task.key),hourly=hourlyByContract.get(task.contract)||[];
   const actualRowsResult=await new Promise((resolve,reject)=>{
    let tx;try{tx=db.transaction([STORE],"readonly")}catch(error){reject(error);return}
    const req=tx.objectStore(STORE).index("series").getAll(task.key);
    req.onsuccess=()=>resolve(normalize((req.result||[]).map(({id,series,...row})=>row),"2H"));
    req.onerror=()=>reject(req.error||tx.error||new Error("2H diagnostic read failed"));
    tx.onerror=tx.onabort=()=>reject(tx.error||new Error("2H diagnostic transaction failed"));
   });
   const hourlyHistoryComplete=hourlyCompleteByContract.get(task.contract)===true;
   if(!hourlyHistoryComplete){
    actual.twoHourSourceCheck={hourlySourceRows:hourly.length,hourlyHistoryComplete:false,checkedRows:0,missingOrExtraPairs:0,ohlcvMismatches:0,volumeVerification:"source-incomplete"};
   }else{
    const expected=aggregate2H(hourly),expectedByTime=new Map(expected.map(row=>[row.t,row])),actualByTime=new Map(actualRowsResult.map(row=>[row.t,row]));
    let missingPairs=0,mismatches=0,checked=0;
    for(const pair of expected){
     const row=actualByTime.get(pair.t);
     if(!row){missingPairs++;continue}
     checked++;
     if(row.o!==pair.o||row.h!==pair.h||row.l!==pair.l||row.c!==pair.c||row.v!==pair.v)mismatches++;
    }
    for(const row of actualRowsResult)if(!expectedByTime.has(row.t))missingPairs++;
    actual.twoHourSourceCheck={hourlySourceRows:hourly.length,hourlyHistoryComplete:true,checkedRows:checked,missingOrExtraPairs:missingPairs,ohlcvMismatches:mismatches,volumeVerification:hourly.length===0||checked===0?"source-incomplete":(missingPairs===0&&mismatches===0?"verified":"failed")};
   }
   actual.fullyVerified=actual.fullyVerified&&isTwoHourSourceCheckVerified(actual.twoHourSourceCheck);
  }
  const complete=series.filter(item=>item.fullyVerified).length;
  return {
   generatedAt:new Date().toISOString(),readOnly:true,database:DB_NAME,databaseVersion:DB_VERSION,
   expectedSeries:plan.length,verifiedSeries:complete,unverifiedSeries:plan.length-complete,
   symbols:instruments.map(item=>item.symbol),timeframes:TIMEFRAMES,
   series
  };
 }
 return Object.freeze({select,refresh,createLocalInventory,refreshAll,ingestRealtime,reconcileBackfillUpdate,resume,suspend,destroy,exportDiagnostics,get state(){const key=keyOf(contract,timeframe);return Object.freeze({symbol,contract,timeframe,count:candles.length,oldestTimestamp:candles[0]?.t??null,newestTimestamp:candles.at(-1)?.t??null,dataReady:loadedKey===key,historyComplete:complete,historyQueue:Object.freeze({running:queueRunning,completed:completed.size,total:instruments.length*TIMEFRAMES.length,failed:Object.fromEntries(failed)})})}});
}
