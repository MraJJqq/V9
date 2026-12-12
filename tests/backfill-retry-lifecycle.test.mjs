import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { createV9BackfillSystem } from "../kline/backfill/v9-backfill-system.js";

test("suspend clears the retry timer and foreground resume rearms it from persisted task deadlines", async () => {
  const events = [];
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const realNow = Date.now;
  const scheduled = [];
  let fetchCalls = 0;

  globalThis.fetch = async () => {
    fetchCalls++;
    throw new Error("synthetic Gate outage during lifecycle test");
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
    instruments: [{ symbol: "LIFECYCLE", gateContract: "LIFECYCLE_USDT" }],
    isHidden: () => false,
    onState: event => events.push(event),
  });

  try {
    await system.start("open");
    const firstFetchCount = fetchCalls;
    const firstDueAt = system.state.retryAt;
    assert.ok(firstDueAt > Date.now(), "initial failures must persist a future retry deadline");
    assert.ok(system.state.retryPending, "initial failure must schedule a retry timer");

    system.suspend();
    assert.equal(system.state.retryPending, false, "background suspension must clear the live timer");
    assert.equal(system.state.retryAt, 0, "a cleared background timer must not remain exposed as active");

    await system.resume();
    assert.equal(fetchCalls, firstFetchCount, "resume before the persisted deadline must not bypass retry backoff");
    assert.ok(system.state.retryPending, "foreground resume must rearm a timer for persisted failed tasks");
    const resumedDueAt = system.state.retryAt;
    assert.ok(resumedDueAt >= firstDueAt, "resume must not shorten the persisted retry backoff");
    const timer = scheduled.find(item => item.active);
    assert.ok(timer, "a fresh foreground retry timer must be installed");

    Date.now = () => resumedDueAt + 1;
    timer.active = false;
    timer.fn(...timer.args);

    for (let index = 0; index < 500; index++) {
      if (fetchCalls > firstFetchCount && !system.state.running) break;
      await new Promise(resolve => originalSetTimeout(resolve, 5));
    }
    assert.ok(fetchCalls > firstFetchCount, "the rearmed timer must automatically retry after its deadline");
  } finally {
    Date.now = realNow;
    system.destroy();
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});
