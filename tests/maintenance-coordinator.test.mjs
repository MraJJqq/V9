import test from "node:test";
import assert from "node:assert/strict";
import { createKlineMaintenanceCoordinator } from "../kline/maintenance-coordinator.js";

const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

test("maintenance coordinator deduplicates cycles and schedules an integrity rerun", async () => {
  const updateGate = deferred(), backfillGate = deferred();
  let updates = 0, backfills = 0, reasons = [];
  const controller = {
    refreshAll() { updates++; return updates === 1 ? updateGate.promise : Promise.resolve("updated"); },
    suspend() {}, resume() {}, destroy() {}
  };
  const backfill = {
    requestFullScan(reason) { backfills++; reasons.push(reason); return backfills === 1 ? backfillGate.promise : Promise.resolve("backfilled"); },
    suspend() {}, resume() {}, destroy() {}
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  const first = coordinator.run();
  assert.equal(coordinator.run(), first, "scheduled calls during an active cycle share the same promise");
  assert.equal(coordinator.run("integrity-mismatch"), first, "integrity mismatch marks one follow-up cycle");
  assert.equal(backfills, 0, "historical audit waits until the latest-data patrol finishes");
  updateGate.resolve("updated");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(backfills, 1, "historical audit starts after the latest-data patrol");
  backfillGate.resolve("backfilled");
  await first;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(updates, 2);
  assert.equal(backfills, 2);
  assert.deepEqual(reasons, ["scheduled", "integrity-mismatch"]);
  coordinator.destroy();
});

test("maintenance coordinator owns suspend, resume and destroy lifecycle", async () => {
  const calls = [];
  const controller = {
    refreshAll: async () => calls.push("update"),
    suspend: () => calls.push("update-suspend"),
    resume: async () => calls.push("update-resume"),
    destroy: () => calls.push("update-destroy")
  };
  const backfill = {
    requestFullScan: async () => calls.push("backfill"),
    suspend: () => calls.push("backfill-suspend"),
    resume: async () => calls.push("backfill-resume"),
    destroy: () => calls.push("backfill-destroy")
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  coordinator.suspend();
  assert.deepEqual(calls, ["update-suspend", "backfill-suspend"]);
  assert.equal(await coordinator.resume(), true);
  assert.deepEqual(calls.slice(2), ["update-resume", "update", "backfill-resume"]);
  coordinator.destroy();
  assert.deepEqual(calls.slice(-2), ["update-destroy", "backfill-destroy"]);
  assert.equal(coordinator.state.destroyed, true);
});


test("maintenance coordinator does not read every cache series for realtime updates", async () => {
  const calls = [];
  const controller = {
    async createLocalInventory() { throw new Error("full inventory must not be requested"); },
    async refreshAll(...args) { calls.push(["update", args.length]); return true; },
    suspend() {}, resume: async () => true, destroy() {}
  };
  const backfill = {
    async requestFullScan(reason, ...args) { calls.push(["backfill", reason, args.length]); return true; },
    suspend() {}, resume: async () => true, destroy() {}
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  await coordinator.run("open");
  assert.deepEqual(calls, [["update", 0], ["backfill", "open", 0]]);
  coordinator.destroy();
});

test("realtime update failure does not block independent history backfill", async () => {
  const calls = [];
  const controller = {
    async refreshAll() { calls.push("update"); throw new Error("WebSocket manager unavailable"); },
    suspend() {}, resume: async () => true, destroy() {}
  };
  const backfill = {
    async requestFullScan() { calls.push("backfill"); return true; },
    suspend() {}, resume: async () => true, destroy() {}
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  const result = await coordinator.run();
  assert.equal(result.update.status, "rejected");
  assert.deepEqual(calls, ["update", "backfill"]);
  assert.equal(result.failed, 1);
  coordinator.destroy();
});

test("resume restarts realtime updates without rebuilding a full cache inventory", async () => {
  const calls = [];
  const controller = {
    async createLocalInventory() { throw new Error("full inventory must not be requested"); },
    async refreshAll(...args) { calls.push(["update", args.length]); },
    suspend() {}, resume: async () => calls.push("resume"), destroy() {}
  };
  const backfill = {
    async requestFullScan() {},
    async resume(...args) { calls.push(["backfill-resume", ...args]); },
    suspend() {}, destroy() {}
  };
  const coordinator = createKlineMaintenanceCoordinator({ controller, backfill, isHidden: () => false });
  coordinator.suspend();
  await coordinator.resume();
  assert.deepEqual(calls, ["resume", ["update", 0], ["backfill-resume"]]);
  coordinator.destroy();
});


test("resume waits for an active cycle and never overlaps update or backfill", async () => {
  const updateGate = deferred();
  let updateCalls = 0, activeUpdates = 0, maxActiveUpdates = 0;
  let activeBackfills = 0, maxActiveBackfills = 0, resumeCalls = 0, fullScanCalls = 0;
  const controller = {
    async refreshAll() {
      updateCalls++;
      activeUpdates++;
      maxActiveUpdates = Math.max(maxActiveUpdates, activeUpdates);
      try {
        if (updateCalls === 1) await updateGate.promise;
      } finally {
        activeUpdates--;
      }
    },
    suspend() {},
    async resume() { resumeCalls++; },
    destroy() {}
  };
  const backfill = {
    async requestFullScan() {
      fullScanCalls++;
      activeBackfills++;
      maxActiveBackfills = Math.max(maxActiveBackfills, activeBackfills);
      await new Promise(resolve => setImmediate(resolve));
      activeBackfills--;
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
  updateGate.resolve();
  await Promise.all([first, resumed]);
  assert.equal(resumeCalls, 1);
  assert.equal(updateCalls, 2);
  assert.equal(fullScanCalls, 0, "the suspended pre-resume cycle must not launch its backfill phase");
  assert.equal(maxActiveUpdates, 1);
  assert.equal(maxActiveBackfills, 1);
  coordinator.destroy();
});
