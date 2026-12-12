import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { createV9BackfillSystem } from "../kline/backfill/v9-backfill-system.js";

const TIMEFRAMES = ["1H", "2H", "4H", "8H", "D"];

test("fresh device open initializes and attempts all 75 symbol/timeframe series", async () => {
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
    const terminalTasks = diagnostics.statusCounts.failed + diagnostics.statusCounts.completed;
    assert.equal(terminalTasks, 75,
      "every planned series must finish this patrol in an explicit completed or failed state");
    assert.equal(diagnostics.statusCounts.pending + diagnostics.statusCounts.running, 0,
      "a finished cold-start patrol must not leave unaccounted pending/running tasks");
    assert.equal(
      events.filter(event => event.status === "backfill-series-failed" || event.status === "backfill-series-completed").length,
      75,
      "every planned series must emit an individual terminal result",
    );
    assert.ok(events.some(event => event.status === "backfill-finished" && event.total === 75));
  } finally {
    system.destroy();
    globalThis.fetch = originalFetch;
  }
});
