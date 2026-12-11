import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { aggregate2H, aggregate2HLive, isValidCandle } from "../kline/gate-kline-controller.js";

const HOUR=3600;
const start=Date.parse("2026-12-11T08:00:00Z")/1000;
const first={t:start,o:100,h:106,l:98,c:104,v:5};
const second={t:start+HOUR,o:104,h:109,l:101,c:107,v:7};

test("each OHLC field is mandatory and finite",()=>{
  for(const field of ["o","h","l","c"]){
    const invalid={...first,[field]:undefined};
    assert.equal(isValidCandle(invalid,"1H"),false,field+" missing must be rejected");
    assert.equal(isValidCandle({...first,[field]:NaN},"1H"),false,field+" NaN must be rejected");
  }
});

test("OHLC high and low must enclose the candle body",()=>{
  assert.equal(isValidCandle({...first,h:103},"1H"),false,"high below open/close is invalid");
  assert.equal(isValidCandle({...first,l:105},"1H"),false,"low above open/close is invalid");
  assert.equal(isValidCandle({...first,h:97,l:98},"1H"),false,"high below low is invalid");
});

test("historical 2H aggregation rejects either malformed hourly leg",()=>{
  const now=(start+3*HOUR)*1000;
  for(const field of ["o","h","l","c"]){
    assert.deepEqual(aggregate2H([{...first,[field]:undefined},second],now),[],field+" missing in first leg");
    assert.deepEqual(aggregate2H([first,{...second,[field]:undefined}],now),[],field+" missing in second leg");
  }
  assert.equal(aggregate2H([first,second],now).length,1,"valid hourly pair still aggregates");
});

test("live 2H aggregation rejects malformed hourly legs",()=>{
  const now=(start+HOUR+1800)*1000;
  for(const field of ["o","h","l","c"]){
    assert.deepEqual(aggregate2HLive([{...first,[field]:undefined},second],now),[]);
    assert.deepEqual(aggregate2HLive([first,{...second,[field]:undefined}],now),[]);
  }
  assert.equal(aggregate2HLive([first,second],now).length,1);
});

test("canvas accepts only complete drawable OHLC candles",async()=>{
  const source=await readFile(new URL("../kline/v9-kline-view.js",import.meta.url),"utf8");
  assert.match(source,/function isDrawableCandle\(row\)/);
  assert.match(source,/a\.filter\(isDrawableCandle\)/);
});
