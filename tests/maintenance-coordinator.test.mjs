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
