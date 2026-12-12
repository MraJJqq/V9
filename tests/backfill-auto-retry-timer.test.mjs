import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { createV9BackfillSystem } from "../kline/backfill/v9-backfill-system.js";

test("failed-series retry timer automatically starts another patrol when due", async () => {
  const events = [];
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const realNow = Date.now;
  const scheduled = [];
  let fetchCalls = 0;

  globalThis.fetch = async () => {
    fetchCalls++;
    throw new Error("synthetic Gate transport failure");
  };
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay >= 30000) {
      const timer = { fn, delay, args, active: true };
      scheduled.push(timer);
      return timer;
    }
    return originalSetTimeout(fn, delay, ...args);
  };
  globalThis.clearTimeout = timer => {
    if (timer && typeof timer === "object" && "active" in timer) {
      timer.active = false;
      return;
    }
    return originalClearTimeout(timer);
  };

  const system = createV9BackfillSystem({
    instruments: [{ symbol: "AUTORETRY", gateContract: "AUTORETRY_USDT" }],
    isHidden: () => false,
    onState: event => events.push(event),
  });

  try {
    await system.start("open");
    const firstFinished = events.filter(event => event.status === "backfill-finished").length;
    const firstFetchCount = fetchCalls;
    const timer = scheduled.find(item => item.active);
    const dueAt = system.state.retryAt;
    assert.ok(firstFinished >= 1, "the initial patrol must finish");
    assert.ok(firstFetchCount > 0, "the initial patrol must attempt Gate requests");
    assert.ok(timer && dueAt > 0, "failed or dependency-deferred work must schedule an automatic retry");
    assert.ok(system.state.retryPending, "the engine must expose a pending retry timer");

    Date.now = () => dueAt + 1;
    timer.active = false;
    timer.fn(...timer.args);

    for (let index = 0; index < 500; index++) {
      if (
        events.filter(event => event.status === "backfill-finished").length > firstFinished &&
        !system.state.running
      ) break;
      await new Promise(resolve => originalSetTimeout(resolve, 5));
    }

    assert.ok(
      events.filter(event => event.status === "backfill-finished").length > firstFinished,
      "the retry timer callback must automatically start and finish a subsequent patrol",
    );
    assert.ok(
      fetchCalls > firstFetchCount,
      "the subsequent patrol must issue new Gate requests without a manual start/resume call",
    );
  } finally {
    Date.now = realNow;
    system.destroy();
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});
