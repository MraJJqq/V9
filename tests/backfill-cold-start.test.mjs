import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { createV9BackfillSystem } from "../kline/backfill/v9-backfill-system.js";

const TIMEFRAMES = ["1H", "2H", "4H", "8H", "D"];

test("fresh device open initializes all 75 series and defers 2H when its 1H source is unavailable", async () => {
  const instruments = Array.from({ length: 15 }, (_, index) => ({
    symbol: `COLD${String(index + 1).padStart(2, "0")}`,
    gateContract: `COLD${String(index + 1).padStart(2, "0")}_USDT`,
  }));
  const events = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("synthetic Gate outage during cold-start inventory");
  };

  const system = createV9BackfillSystem({
    instruments,
    isHidden: () => false,
    onState: event => events.push(event),
  });

  try {
    const result = await system.start("open");
    const diagnostics = await system.exportDiagnostics();
    const expectedKeys = new Set(
      instruments.flatMap(instrument =>
        TIMEFRAMES.map(timeframe =>
          `gate-usdt:${instrument.gateContract}:${timeframe}`,
        ),
      ),
    );
    const actualKeys = new Set(diagnostics.tasks.map(task =>
      `gate-usdt:${task.contract}:${task.timeframe}`,
    ));

    assert.equal(diagnostics.expectedSeries, 75);
    assert.equal(diagnostics.totalTasks, 75, "a clean local database must create one task for every series");
    assert.equal(actualKeys.size, 75, "all symbol/timeframe combinations must be represented exactly once");
    assert.deepEqual([...actualKeys].sort(), [...expectedKeys].sort());
    assert.ok(events.some(event =>
      event.status === "backfill-started" && event.total === 75 && event.concurrency === 2,
    ), "the cold-start patrol must submit all 75 series to the bounded worker queue");
    assert.equal(result.total, 75);

    const deferredTwoHour = diagnostics.tasks.filter(task => task.status === "pending");
    assert.equal(diagnostics.statusCounts.failed + diagnostics.statusCounts.completed + deferredTwoHour.length, 75,
      "all planned series must be explicitly completed, failed, or dependency-deferred");
    assert.equal(diagnostics.statusCounts.running, 0, "a finished patrol must not leave running tasks");
    assert.equal(deferredTwoHour.length, 15,
      "each 2H series must remain pending while its corresponding 1H source cannot be verified");
    assert.ok(deferredTwoHour.every(task =>
      task.timeframe === "2H" &&
      task.nextRetryAt > 0 &&
      String(task.lastError || "").startsWith("2H verification deferred:"),
    ), "deferred 2H tasks must retain a concrete reason and automatic retry time");
    assert.equal(
      events.filter(event => event.status === "backfill-series-failed" || event.status === "backfill-series-completed").length,
      75,
      "each planned series must emit an individual worker result before the 2H source dependency is applied",
    );
    assert.ok(events.some(event => event.status === "backfill-finished" && event.total === 75));
  } finally {
    system.destroy();
    globalThis.fetch = originalFetch;
  }
});
