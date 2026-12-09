import test from "node:test";
import assert from "node:assert/strict";
import { createKlineMaintenanceCoordinator } from "../kline/maintenance-coordinator.js";

const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

test("maintenance coordinator deduplicates backfill cycles and schedules an integrity rerun", async () => {
  const backfillGate = deferred();
  let backfills = 0, reasons = [];
  const controller = {
    refreshAll() { throw new Error("redundant realtime refresh must not run"); },
    suspend() {}, resume() {}, destroy() {}
  };
  const backfill = {
    requestFullScan(reason) {
      backfills++;
      reasons.push(reason);
      return backfills === 1 ? backfillGate.promise : Promise.resolve("backfilled");
    },
    suspend() {}, resume() {}, destroy() {}
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  const first = coordinator.run();
  assert.equal(coordinator.run(), first, "scheduled calls during an active cycle share the same promise");
  assert.equal(coordinator.run("integrity-mismatch"), first, "integrity mismatch marks one follow-up cycle");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(backfills, 1);
  backfillGate.resolve("backfilled");
  await first;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(backfills, 2);
  assert.deepEqual(reasons, ["scheduled", "integrity-mismatch"]);
  coordinator.destroy();
});

test("maintenance coordinator owns controller and backfill lifecycle without running a second update pass", async () => {
  const calls = [];
  const controller = {
    refreshAll() { throw new Error("redundant realtime refresh must not run"); },
    suspend: () => calls.push("controller-suspend"),
    resume: async () => calls.push("controller-resume"),
    destroy: () => calls.push("controller-destroy")
  };
  const backfill = {
    requestFullScan: async () => calls.push("backfill"),
    suspend: () => calls.push("backfill-suspend"),
    resume: async () => calls.push("backfill-resume"),
    destroy: () => calls.push("backfill-destroy")
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  coordinator.suspend();
  assert.deepEqual(calls, ["controller-suspend", "backfill-suspend"]);
  assert.equal(await coordinator.resume(), true);
  assert.deepEqual(calls.slice(2), ["controller-resume", "backfill-resume"]);
  coordinator.destroy();
  assert.deepEqual(calls.slice(-2), ["controller-destroy", "backfill-destroy"]);
  assert.equal(coordinator.state.destroyed, true);
});

test("startup performs one full-history integrity entry without cache inventory or realtime REST patrol", async () => {
  const calls = [];
  const controller = {
    async createLocalInventory() { throw new Error("full inventory must not be requested"); },
    refreshAll() { throw new Error("redundant realtime refresh must not run"); },
    suspend() {}, resume: async () => true, destroy() {}
  };
  const backfill = {
    async requestFullScan(reason, ...args) { calls.push(["backfill", reason, args.length]); return true; },
    suspend() {}, resume: async () => true, destroy() {}
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  await coordinator.run("open");
  assert.deepEqual(calls, [["backfill", "open", 0]]);
  coordinator.destroy();
});

test("backfill failure is reported without invoking a duplicate realtime update pass", async () => {
  const controller = {
    refreshAll() { throw new Error("redundant realtime refresh must not run"); },
    suspend() {}, resume: async () => true, destroy() {}
  };
  const backfill = {
    async requestFullScan() { throw new Error("simulated backfill failure"); },
    suspend() {}, resume: async () => true, destroy() {}
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  const result = await coordinator.run();
  assert.equal(result.backfill.status, "rejected");
  assert.equal(result.failed, 1);
  coordinator.destroy();
});

test("resume restarts the connection controller and runs the backfill resume path once", async () => {
  const calls = [];
  const controller = {
    refreshAll() { throw new Error("redundant realtime refresh must not run"); },
    suspend() {}, resume: async () => calls.push("controller-resume"), destroy() {}
  };
  const backfill = {
    async requestFullScan() {},
    async resume(...args) { calls.push(["backfill-resume", ...args]); },
    suspend() {}, destroy() {}
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  coordinator.suspend();
  await coordinator.resume();
  assert.deepEqual(calls, ["controller-resume", ["backfill-resume"]]);
  coordinator.destroy();
});

test("resume waits for an active backfill cycle and never overlaps backfill work", async () => {
  const backfillGate = deferred();
  let activeBackfills = 0, maxActiveBackfills = 0, resumeCalls = 0, fullScanCalls = 0;
  const controller = {
    refreshAll() { throw new Error("redundant realtime refresh must not run"); },
    suspend() {},
    async resume() { resumeCalls++; },
    destroy() {}
  };
  const backfill = {
    async requestFullScan() {
      fullScanCalls++;
      activeBackfills++;
      maxActiveBackfills = Math.max(maxActiveBackfills, activeBackfills);
      try { await backfillGate.promise; } finally { activeBackfills--; }
    },
    async resume() {
      activeBackfills++;
      maxActiveBackfills = Math.max(maxActiveBackfills, activeBackfills);
      await new Promise(resolve => setImmediate(resolve));
      activeBackfills--;
    },
    suspend() {},
    destroy() {}
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  const first = coordinator.run("open");
  await new Promise(resolve => setImmediate(resolve));
  coordinator.suspend();
  const resumed = coordinator.resume();
  backfillGate.resolve();
  await Promise.all([first, resumed]);
  assert.equal(resumeCalls, 1);
  assert.equal(fullScanCalls, 1);
  assert.equal(maxActiveBackfills, 1);
  coordinator.destroy();
});
