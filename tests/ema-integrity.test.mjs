import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { EMA_PERIODS, calculateVegasEma, seedEmaValue, advanceEmaValue } from "../kline/ema-engine.js";

test("all seven EMA periods use SMA seed and the standard recursive EMA formula", () => {
  const rows = Array.from({ length: 700 }, (_, i) => ({ t: (i + 1) * 3600, c: 100 + i * 0.25 + (i % 7) }));
  const calculated = calculateVegasEma(rows);
  assert.deepEqual([...calculated.keys()], [...EMA_PERIODS]);
  for (const period of EMA_PERIODS) {
    const values = calculated.get(period);
    assert.ok(Number.isNaN(values[period - 2]));
    assert.equal(values[period - 1], seedEmaValue(rows, period));
    for (let i = period; i < rows.length; i++) {
      assert.ok(Math.abs(values[i] - advanceEmaValue(rows[i].c, values[i - 1], period)) < 1e-10);
    }
  }
});

test("REST render cannot mistake a boolean verification flag for EMA value arrays", async () => {
  const source = await readFile(new URL("../kline/gate-kline-controller.js", import.meta.url), "utf8");
  assert.match(source, /if\(!complete\|\|!emaValues\|\|typeof emaValues!==\"object\"\|\|Array\.isArray\(emaValues\)\)/);
  assert.match(source, /async function verifyLatestEma\(key,rows,db\)\{[\s\S]*?return readEmaSeries\(key,rows,db\)/);
  assert.match(source, /const db=await getDB\(\),verifiedEma=db\?await verifyLatestEma\(key,persistedRows,db\):null/);
  assert.match(source, /const emaDB=await getDB\(\),verifiedEma=emaDB\?await verifyLatestEma\(key,repaired,emaDB\):null/);
});

test("incremental EMA corruption triggers a full-series rebuild before success", async () => {
  const source = await readFile(new URL("../kline/gate-kline-controller.js", import.meta.url), "utf8");
  assert.match(source, /let verified=await readEmaSeries\(key,sourceRows,db\)/);
  assert.match(source, /if\(!verified&&!full\)\{[\s\S]*?result=await ensureEmaSeries\(key,sourceRows,db\)/);
  assert.match(source, /if\(!verified\)throw new Error\(\"EMA full-series independent verification failed\"\)/);
});

test("diagnostics validate EMA record identity, closed-source signature and latest snapshot", async () => {
  const source = await readFile(new URL("../kline/gate-kline-controller.js", import.meta.url), "utf8");
  assert.match(source, /emaMeta\.valid===true/);
  assert.match(source, /sameCandleSnapshot\(emaMeta\.newestCandleSnapshot,rows\.at\(-1\)\)/);
  assert.match(source, /emaMeta\.closedSourceSignature===closedEmaSourceSignature\(rows,task\.timeframe\)/);
  assert.match(source, /record\.id!==task\.key\+\"\|\"\+candle\.t\|\|record\.series!==task\.key/);
});


test("EMA is deferred until the exchange history boundary proof and complete snapshot are verified", async () => {
  const source = await readFile(new URL("../kline/gate-kline-controller.js", import.meta.url), "utf8");
  assert.match(source, /function isEmaHistoryReady\(snapshot,rows,tf,now=Date\.now\(\)\)/);
  assert.match(source, /snapshot\.historyBoundaryReached===true&&snapshot\.historyComplete===true/);
  assert.match(source, /isHistoryCacheConsistent\(snapshot,rows,tf\)&&/);
  assert.match(source, /historyReq=metaStore\.get\(key\)/);
  assert.match(source, /isEmaHistoryReady\(historyMeta,rows,tf\)/);
  assert.match(source, /resolve\(emptyEmaSeries\(rows\)\)/);
  assert.match(source, /invalidationReason:"history-boundary-not-verified"/);
  assert.match(source, /if\(!complete\|\|!emaValues/);
});

test("partial-history backfill cannot trigger a local EMA fallback in the renderer", async () => {
  const source = await readFile(new URL("../kline/gate-kline-controller.js", import.meta.url), "utf8");
  const render = source.match(/function render\(rows,[\s\S]*?\n\s*async function repairGaps/);
  assert.ok(render, "controller renderer must exist");
  assert.doesNotMatch(render[0], /calculateEmaRows/,
    "the chart renderer must never calculate EMA locally or fall back to partial history");
  assert.match(render[0], /setVegasEmaCandles\?\.\(\[\],\{\}\)/,
    "missing verified EMA values must clear the overlay instead of drawing a fallback");
});
