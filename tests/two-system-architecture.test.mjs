import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("runtime has exactly two top-level K-line systems", async () => {
  const runtime = await read("../modules/v9-runtime.js");
  assert.match(runtime, /createGateWebSocketSubscriptions/);
  assert.match(runtime, /createV9BackfillSystem/);
  assert.doesNotMatch(runtime, /createKlineMaintenanceCoordinator|maintenance-coordinator/);
  assert.doesNotMatch(runtime, /controller\.refreshAll|runKlineMaintenance/);
});

test("reconnect recovery is delegated to historical backfill, not a latest-data sweep", async () => {
  const runtime = await read("../modules/v9-runtime.js");
  assert.match(runtime, /onResync:[\s\S]{0,240}backfill\.requestFullScan\("websocket-reconnect"\)/);
  assert.doesNotMatch(runtime, /onResync:[^\n]*refreshAll/);
  assert.match(runtime, /realtime-gap-detected/);
  assert.match(runtime, /requestFullScan\("integrity-mismatch",s\.key\)/);
});

test("series selection is cache-first and has no latest REST poll", async () => {
  const controller = await read("../kline/gate-kline-controller.js");
  const selectStart = controller.indexOf("async function select(");
  const selectEnd = controller.indexOf("\n function suspend()", selectStart);
  assert.ok(selectStart >= 0 && selectEnd > selectStart);
  const select = controller.slice(selectStart, selectEnd);
  assert.match(select, /Promise\.all\(\[read\(key\),getDB\(\)\]\)/);
  assert.doesNotMatch(select, /latestDailyUtc8|request\(|fetch\(|refreshAll|updateLatest/);
  assert.doesNotMatch(controller, /async function updateLatest\(|async function refreshAll\(|function createLocalInventory\(|async function repairGaps\(/);
});

test("D keeps the exchange UTC+8 daily adapter and never relabels the WS daily bar", async () => {
  const controller = await read("../kline/gate-kline-controller.js");
  assert.ok(controller.includes("interval=1d&limit=") && controller.includes("timezone=utc8"), "D REST adapter must explicitly request UTC+8 native daily candles");
  assert.match(controller, /async function refreshDailyUtc8\(/);
  assert.match(controller, /if\(tf==="D"\)[\s\S]{0,120}refreshDailyUtc8\(nextContract\)/);
  assert.doesNotMatch(controller, /rawRows\.map\(.*timezone|shift.*86400/);
});

test("startup and reconnect run the historical backfill engine", async () => {
  const runtime = await read("../modules/v9-runtime.js");
  assert.match(runtime, /void backfill\.start\(\)/);
  assert.match(runtime, /void backfill\.resume\(\)/);
  assert.match(runtime, /void backfill\.requestFullScan\("websocket-reconnect"\)/);
});
